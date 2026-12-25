import Dexie, { type ObservabilitySet } from 'dexie';
import { db } from '../db';
import type { ExportBundle, ValidatedBackupImport } from '../db/repositories/exportImportRepo';
import type { BackupState, SnapshotSource, SnapshotSummary } from '../entities/app/localBackup';

export const SNAPSHOT_LIMIT = 5;
export const SNAPSHOT_INTERVAL_MINUTES = 15;
const INTERVAL = SNAPSHOT_INTERVAL_MINUTES * 60_000;
const WEEK = 7 * 24 * 60 * 60_000;
const stores = () => [db.tasks, db.projects, db.dailyLogs, db.ledgerEvents, db.rewards, db.appMeta];
const localStores = () => [db.localSnapshots, db.backupState];

export const readBackupState = async (): Promise<BackupState> =>
  (await db.backupState.get('local')) ?? { key: 'local', snapshots: [] };

export function exportReminder(state: BackupState, now = Date.now()) {
  if (!state.lastExportAt) return 'never';
  if (state.restoredAt && state.restoredAt >= state.lastExportAt) return 'restored';
  return now - state.lastExportAt >= WEEK ? 'overdue' : 'recent';
}

// Browser APIs confirm that we requested the download, not that the user kept the file.
export function recordBackupExport(exportedAt: number) {
  return db.transaction('rw', db.backupState, async () => {
    const state = await readBackupState();
    if (!state.lastExportAt || state.lastExportAt < exportedAt) {
      await db.backupState.put({ ...state, lastExportAt: exportedAt });
    }
  });
}

function autoDelay(state: BackupState, now: number) {
  const last = Math.max(state.snapshots[0]?.createdAt ?? 0, state.restoredAt ?? 0,
    state.snapshots.length ? state.checkedAt ?? 0 : 0);
  return last && last <= now ? Math.max(0, last + INTERVAL - now) : 0;
}

function noteCount(meta: Record<string, unknown>) {
  const value = meta.notes as { notes?: unknown[] } | unknown[] | undefined;
  const notes = Array.isArray(value) ? value : value?.notes;
  return Array.isArray(notes) ? notes.length : 0;
}

export function hasSnapshotData(data: Omit<ExportBundle, 'meta'>) {
  const { tasks, projects, rewards, dailyLogs, ledgerEvents, appMeta } = data;
  if (tasks.length || projects.length || rewards.length || dailyLogs.length || ledgerEvents.length) return true;
  if (noteCount(appMeta)) return true;
  return ['balanceWheel', 'skillsStats', 'skillsGoals', 'skillsNotes', 'skillsSnapshots',
    'taskmanTemplates', 'tetris.records', 'handwrittenBackground'].some(key => Boolean(appMeta[key]));
}

type Repository = typeof import('../db/repositories/exportImportRepo');
type SaveResult = { kind: 'saved' | 'empty' | 'unchanged' } | { kind: 'deferred'; delay: number };

// Call inside one read/write transaction. Even concurrent tabs see the last committed snapshot.
async function capture(
  repo: Repository, source: SnapshotSource, state: BackupState, keepId?: string
): Promise<SaveResult> {
  const now = Date.now();
  const delay = autoDelay(state, now);
  if (source === 'auto' && delay) return { kind: 'deferred', delay };
  const { meta, ...data } = await repo.readAllForExport({
    schemaVersion: 1, exportedAt: new Date(now).toISOString(), source: 'taskman-pwa'
  });
  if (!hasSnapshotData(data) && (source === 'auto' || !Object.keys(data.appMeta).length)) {
    return { kind: 'empty' };
  }
  const json = JSON.stringify(data);
  const latest = state.snapshots[0];
  if (latest && (await db.localSnapshots.get(latest.id))?.json === json) {
    // Other tabs should not read the entire database again just to confirm the same result.
    if (source === 'auto') await db.backupState.put({ ...state, checkedAt: now });
    return { kind: 'unchanged' };
  }
  const id = globalThis.crypto?.randomUUID?.() ?? `${now}-${Math.random().toString(36).slice(2)}`;
  const summary: SnapshotSummary = {
    id, source, createdAt: now, tasks: data.tasks.length, projects: data.projects.length,
    notes: noteCount(data.appMeta), events: data.ledgerEvents.length
  };
  const snapshots = [summary, ...state.snapshots];
  if (snapshots.length > SNAPSHOT_LIMIT) {
    const last = snapshots.length - 1;
    const [expired] = snapshots.splice(snapshots[last].id === keepId ? last - 1 : last, 1);
    await db.localSnapshots.delete(expired.id);
  }
  await db.localSnapshots.add({ id, meta, json });
  await db.backupState.put({ ...state, snapshots, checkedAt: now });
  return { kind: 'saved' };
}

export async function saveLocalSnapshot(source: 'auto' | 'manual'): Promise<SaveResult> {
  if (source === 'auto') {
    const delay = autoDelay(await readBackupState(), Date.now());
    if (delay) return { kind: 'deferred', delay };
  }
  const repo = await import('../db/repositories/exportImportRepo');
  const result = await db.transaction('rw', [...stores(), ...localStores()], async () =>
    capture(repo, source, await readBackupState()));
  reportAutoFailure(false);
  return result;
}

export function removeLocalSnapshot(id: string) {
  return db.transaction('rw', localStores(), async () => {
    const state = await readBackupState();
    await db.localSnapshots.delete(id);
    await db.backupState.put({ ...state, snapshots: state.snapshots.filter(item => item.id !== id) });
  });
}

// Both restore paths snapshot the previous data and replace it atomically.
// A missing snapshot, invalid payload, quota failure or write error rolls everything back.
export async function restoreWithSnapshot(input: { id: string } | { backup: ValidatedBackupImport }) {
  const repo = await import('../db/repositories/exportImportRepo');
  await db.transaction('rw', [...stores(), ...localStores()], async () => {
    const state = await readBackupState();
    let backup: ValidatedBackupImport;
    if ('id' in input) {
      const snapshot = await db.localSnapshots.get(input.id);
      if (!snapshot || !state.snapshots.some(entry => entry.id === input.id)) {
        throw new Error('Snapshot is no longer available');
      }
      backup = repo.validateBackupImportPayload(
        { meta: snapshot.meta, data: JSON.parse(snapshot.json) }, { recoverProjects: true }
      );
    } else {
      backup = input.backup;
    }
    await capture(repo, 'restore', state, 'id' in input ? input.id : undefined);
    await repo.replaceAllFromValidatedImport(backup);
    await db.backupState.put({ ...await readBackupState(), restoredAt: Date.now() });
  });
}

// If storage is full, even persisting the warning could fail. Keep it in memory.
let autoFailed = false;
const subscribers = new Set<() => void>();
function reportAutoFailure(failed: boolean) {
  if (failed === autoFailed) return;
  autoFailed = failed;
  subscribers.forEach(notify => notify());
}
export const getSnapshotWarning = () => autoFailed;
export function subscribeSnapshotWarning(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

export function startLocalSnapshots() {
  let stopped = false;
  let timer: number | undefined;
  let scheduledAt = 0;
  let nextAllowed = 0;
  const save = async () => {
    timer = undefined;
    try {
      const result = await saveLocalSnapshot('auto');
      if (result.kind === 'empty') return;
      nextAllowed = Date.now() + (result.kind === 'deferred' ? result.delay : INTERVAL);
      if (result.kind === 'deferred' || timer !== undefined) schedule(0);
    } catch {
      // A full disk must not trigger a fresh database scan on every edit.
      nextAllowed = Date.now() + INTERVAL;
      if (timer !== undefined) schedule(0);
      reportAutoFailure(true);
    }
  };
  function schedule(delay: number) {
    if (stopped) return;
    const now = Date.now();
    const next = Math.max(now + delay, nextAllowed);
    // Keep the earliest eligible deadline even while edits continue in other tabs.
    if (timer !== undefined) {
      if (scheduledAt <= next && scheduledAt >= nextAllowed) return;
      window.clearTimeout(timer);
    }
    scheduledAt = next;
    timer = window.setTimeout(save, next - now);
  }
  const prefixes = stores().map(table => `idb://${db.name}/${table.name}/`);
  const onChange = (parts: ObservabilitySet) => {
    if (Object.keys(parts).some(key => prefixes.some(prefix => key.startsWith(prefix)))) schedule(1500);
  };
  Dexie.on.storagemutated.subscribe(onChange);
  // Include existing databases and edits made just before a tab was closed.
  schedule(5000);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    Dexie.on.storagemutated.unsubscribe(onChange);
  };
}
