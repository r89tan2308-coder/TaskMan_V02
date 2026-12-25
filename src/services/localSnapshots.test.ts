import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import '../db/repositories/exportImportRepo';
import type { BackupState, SnapshotRecord } from '../entities/app/localBackup';
import type { ExportBundle } from '../db/repositories/exportImportRepo';

const storage = vi.hoisted(() => ({
  state: undefined as BackupState | undefined,
  snapshots: new Map<string, SnapshotRecord>(),
  tail: Promise.resolve() as Promise<unknown>,
  read: vi.fn(),
  replace: vi.fn()
}));

vi.mock('../db', () => ({
  db: {
    name: 'taskman',
    tasks: { name: 'tasks' }, projects: { name: 'projects' }, rewards: { name: 'rewards' },
    appMeta: { name: 'appMeta' }, dailyLogs: { name: 'dailyLogs' }, ledgerEvents: { name: 'ledgerEvents' },
    transaction: (_mode: string, _tables: unknown, work: () => Promise<unknown>) => {
      const result = storage.tail.then(work);
      storage.tail = result.catch(() => undefined);
      return result;
    },
    backupState: {
      get: async () => storage.state,
      put: async (value: BackupState) => { storage.state = value; }
    },
    localSnapshots: {
      get: async (id: string) => storage.snapshots.get(id),
      add: async (item: SnapshotRecord) => { storage.snapshots.set(item.id, item); },
      delete: async (id: string) => { storage.snapshots.delete(id); }
    }
  }
}));
vi.mock('dexie', () => ({
  default: { on: { storagemutated: { subscribe: vi.fn(), unsubscribe: vi.fn() } } }
}));
vi.mock('../db/repositories/exportImportRepo', async importOriginal => ({
  ...await importOriginal<typeof import('../db/repositories/exportImportRepo')>(),
  readAllForExport: storage.read,
  replaceAllFromValidatedImport: storage.replace
}));

import {
  exportReminder, readBackupState, recordBackupExport, removeLocalSnapshot, restoreWithSnapshot,
  saveLocalSnapshot, SNAPSHOT_INTERVAL_MINUTES, SNAPSHOT_LIMIT, startLocalSnapshots, getSnapshotWarning
} from './localSnapshots';

const initialTime = Date.parse('2026-04-01T12:00:00Z');
const week = 7 * 86_400_000;
const data = (appMeta: Record<string, unknown> = {}): Omit<ExportBundle, 'meta'> => ({
  tasks: [], projects: [], rewards: [], ledgerEvents: [], dailyLogs: [], appMeta
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', globalThis);
  vi.setSystemTime(initialTime);
  storage.state = undefined;
  storage.snapshots.clear();
  storage.read.mockReset().mockImplementation(meta => ({ meta, ...data({ skillsLayout: { showAdvanced: false } }) }));
  storage.replace.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('local recovery', () => {
  it('keeps the first deadline during continuous edits and stops on unmount', async () => {
    let revision = 0;
    storage.read.mockImplementation(meta => ({ meta, ...data({ tetris: revision++, skillsStats: {} }) }));
    const stop = startLocalSnapshots();
    const changed = vi.mocked(Dexie.on.storagemutated.subscribe).mock.calls[0][0];
    try {
      for (let index = 0; index < 6; index++) {
        changed({ 'idb://taskman/tasks/bucket': { d: 1, from: 'inbox', to: 'today' } });
        await vi.advanceTimersByTimeAsync(500);
      }
      expect(storage.read).toHaveBeenCalledOnce();
      expect(storage.snapshots.size).toBe(1);
      await vi.advanceTimersByTimeAsync(SNAPSHOT_INTERVAL_MINUTES * 60_000);
      expect(storage.read).toHaveBeenCalledTimes(2);
      changed({ 'idb://taskman/localSnapshots/': { d: 1, from: 'first', to: 'last' } });
      expect(vi.getTimerCount()).toBe(0);
      changed({ 'idb://taskman/appMeta/': { d: 1, from: 'notes', to: 'notes' } });
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      stop();
    }
    expect(Dexie.on.storagemutated.unsubscribe).toHaveBeenCalledWith(changed);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shares a single full read between tabs even if the older snapshot is unchanged', async () => {
    storage.read.mockImplementation(meta => ({ meta, ...data({ notes: { notes: [{}] } }) }));
    await saveLocalSnapshot('manual');
    storage.read.mockClear();
    vi.setSystemTime(initialTime + week);
    const results = await Promise.all([saveLocalSnapshot('auto'), saveLocalSnapshot('auto')]);
    expect(results.map(result => result.kind).sort()).toEqual(['deferred', 'unchanged']);
    expect(storage.read).toHaveBeenCalledOnce();
    expect(storage.snapshots.size).toBe(1);
    expect((await readBackupState()).snapshots[0].createdAt).toBe(initialTime);
  });

  it('backs off after an automatic storage failure and clears the warning on success', async () => {
    storage.read.mockRejectedValueOnce(new Error('Storage full'));
    const stop = startLocalSnapshots();
    try {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(getSnapshotWarning()).toBe(true);
      const changed = vi.mocked(Dexie.on.storagemutated.subscribe).mock.calls[0][0];
      changed({ 'idb://taskman/tasks/': { d: 1, from: 'one', to: 'two' } });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(storage.read).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(SNAPSHOT_INTERVAL_MINUTES * 60_000);
      expect(storage.read).toHaveBeenCalledTimes(2);
      expect(getSnapshotWarning()).toBe(false);
    } finally {
      stop();
    }
  });

  it('ignores app defaults, coalesces identical snapshots and reads changed data after the interval', async () => {
    expect(await saveLocalSnapshot('auto')).toEqual({ kind: 'empty' });
    let revision = 1;
    storage.read.mockImplementation(meta => ({ meta, ...data({ skillsNotes: {
      skills: { a: String(revision) }, characteristics: {}
    } }) }));
    expect(await saveLocalSnapshot('auto')).toEqual({ kind: 'saved' });
    vi.setSystemTime(initialTime + 100);
    expect(await saveLocalSnapshot('auto')).toEqual({
      kind: 'deferred', delay: SNAPSHOT_INTERVAL_MINUTES * 60_000 - 100
    });
    expect(storage.read).toHaveBeenCalledTimes(2);
    expect(await saveLocalSnapshot('manual')).toEqual({ kind: 'unchanged' });
    revision++;
    vi.setSystemTime(initialTime + SNAPSHOT_INTERVAL_MINUTES * 60_000);
    expect(await saveLocalSnapshot('auto')).toEqual({ kind: 'saved' });
    expect(storage.snapshots.size).toBe(2);
    expect(exportReminder(await readBackupState())).toBe('never');
  });

  it('limits the list, keeps a rollback point and never accepts a stale snapshot selection', async () => {
    let revision = 0;
    storage.read.mockImplementation(meta => ({ meta, ...data({ revision: revision++ }) }));
    for (let i = 0; i <= SNAPSHOT_LIMIT; i++) await saveLocalSnapshot('manual');
    const before = await readBackupState();
    expect(before.snapshots).toHaveLength(SNAPSHOT_LIMIT);
    expect(storage.snapshots.size).toBe(SNAPSHOT_LIMIT);
    const selected = before.snapshots[SNAPSHOT_LIMIT - 1].id;
    await restoreWithSnapshot({ id: selected });
    expect(storage.replace.mock.calls[0][0].data.appMeta).toEqual({ revision: 1 });
    const [recovery] = (await readBackupState()).snapshots;
    expect(recovery.source).toBe('restore');
    expect(storage.snapshots.size).toBe(SNAPSHOT_LIMIT);
    expect(storage.snapshots.has(selected)).toBe(true);
    expect(JSON.parse(storage.snapshots.get(recovery.id)!.json).appMeta).toEqual({ revision: SNAPSHOT_LIMIT + 1 });
    await removeLocalSnapshot(selected);
    await expect(restoreWithSnapshot({ id: selected })).rejects.toThrow();
    expect(storage.replace).toHaveBeenCalledTimes(1);
    expect(storage.snapshots.has(selected)).toBe(false);
  });

  it('validates a snapshot before replacing any records', async () => {
    await saveLocalSnapshot('manual');
    const [{ id }] = (await readBackupState()).snapshots;
    storage.snapshots.get(id)!.json = '{"tasks":"invalid"}';
    await expect(restoreWithSnapshot({ id })).rejects.toThrow(/Invalid backup/);
    expect(storage.replace).not.toHaveBeenCalled();
    expect(storage.read).toHaveBeenCalledOnce();
  });

  it('retains the most recent full export time and reminds again after a restore or a week', async () => {
    await recordBackupExport(initialTime);
    await recordBackupExport(initialTime - week);
    const state = await readBackupState();
    expect(state.lastExportAt).toBe(initialTime);
    expect(exportReminder(state, initialTime + week - 1)).toBe('recent');
    expect(exportReminder(state, initialTime + week)).toBe('overdue');
    vi.setSystemTime(initialTime + 1000);
    await restoreWithSnapshot({ backup: {
      meta: { schemaVersion: 1, exportedAt: new Date().toISOString() }, data: data(), repairedQuotaCount: 0
    } });
    expect(exportReminder(await readBackupState())).toBe('restored');
    await recordBackupExport(initialTime + 2000);
    expect(exportReminder(await readBackupState())).toBe('recent');
  });
});
