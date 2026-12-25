import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  const records = new Map<string, { key: string; value: unknown; updatedAt: string }>();
  const state = { tail: Promise.resolve<unknown>(undefined), inTransaction: false };
  const appMeta = {
    get: vi.fn(async (key: string) => structuredClone(records.get(key))),
    put: vi.fn(async (entry: { key: string; value: unknown; updatedAt: string }) => {
      if (!state.inTransaction) throw new Error('Note write outside transaction');
      records.set(entry.key, structuredClone(entry));
    })
  };
  const transaction = vi.fn((_mode: string, _table: unknown, callback: () => Promise<unknown>) => {
    const result = state.tail.then(async () => {
      state.inTransaction = true;
      try { return await callback(); } finally { state.inTransaction = false; }
    });
    state.tail = result.catch(() => undefined);
    return result;
  });
  return { records, state, db: { appMeta, transaction } };
});

vi.mock('../index', () => ({ db: harness.db }));

import {
  addNoteEntry, deleteNoteEntry, initializeNotes, NotesConflictError,
  reorderNoteEntries, updateNoteEntry, type NoteEntry
} from './notesRepo';

const makeNote = (id: string): NoteEntry => ({
  id, title: id, summary: '', body: 'Original', rarity: 'common', sortOrder: 10,
  createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z'
});
const seed = (key: string, value: unknown) => harness.records.set(key, { key, value, updatedAt: '2026-09-01T00:00:00.000Z' });
const storedNotes = () => (harness.records.get('notes')?.value as { notes: NoteEntry[] }).notes;

describe('transactional note mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.records.clear();
    harness.state.tail = Promise.resolve();
    harness.state.inTransaction = false;
    seed('notes', { notes: [makeNote('original')] });
    seed('notesBootstrapVersion', 2);
  });

  it('preserves another tab’s added note when saving an older note snapshot', async () => {
    const original = makeNote('original');
    await addNoteEntry(makeNote('added-in-another-tab'));
    await updateNoteEntry(original, { ...original, body: 'Edited' });
    expect(storedNotes()).toEqual([makeNote('added-in-another-tab'), { ...original, body: 'Edited' }]);
  });

  it('serializes concurrent additions without dropping either note', async () => {
    await Promise.all([addNoteEntry(makeNote('tab-a')), addNoteEntry(makeNote('tab-b'))]);
    expect(storedNotes().map((note) => note.id).sort()).toEqual(['original', 'tab-a', 'tab-b']);
  });

  it('does not edit or delete multiple notes in a damaged local database', async () => {
    const original = makeNote('original');
    const other = { ...original, body: 'Another text' };
    seed('notes', { notes: [original, other] });
    await expect(updateNoteEntry(original, { ...original, body: 'Edit' })).rejects.toBeInstanceOf(NotesConflictError);
    await expect(deleteNoteEntry(original)).rejects.toBeInstanceOf(NotesConflictError);
    expect(storedNotes()).toEqual([original, other]);
  });

  it('rejects edits and deletes of an updated note, even when timestamps match', async () => {
    const original = makeNote('original');
    const revised = { ...original, body: 'Newer contents' };
    await updateNoteEntry(original, revised);
    await expect(updateNoteEntry(original, { ...original, body: 'Stale contents' })).rejects.toBeInstanceOf(NotesConflictError);
    await expect(deleteNoteEntry(original)).rejects.toBeInstanceOf(NotesConflictError);
    expect(storedNotes()).toEqual([revised]);
  });

  it('does not resurrect pre-restore notes or erase notes from a restored backup', async () => {
    const original = makeNote('original');
    seed('notes', { notes: [makeNote('restored')] });
    await expect(updateNoteEntry(original, original)).rejects.toBeInstanceOf(NotesConflictError);
    await expect(deleteNoteEntry(original)).rejects.toBeInstanceOf(NotesConflictError);
    expect(storedNotes()).toEqual([makeNote('restored')]);
  });

  it('deletes only the selected note and preserves concurrent additions', async () => {
    await addNoteEntry(makeNote('new'));
    await deleteNoteEntry(makeNote('original'));
    expect(storedNotes()).toEqual([makeNote('new')]);
  });

  it('reorders current notes without copying stale content or losing new notes', async () => {
    const original = makeNote('original');
    await addNoteEntry(makeNote('new'));
    await reorderNoteEntries([original], [{ ...original, sortOrder: 5 }]);
    expect(storedNotes()).toEqual([makeNote('new'), { ...original, sortOrder: 5 }]);
    await expect(reorderNoteEntries([original], [original])).rejects.toBeInstanceOf(NotesConflictError);
  });

  it('upgrades legacy array notes once and preserves writes queued by another tab', async () => {
    seed('notes', [makeNote('legacy')]);
    seed('notesBootstrapVersion', 1);
    const upgrade = vi.fn((notes: NoteEntry[]) => [makeNote('seed'), ...notes]);
    await Promise.all([
      initializeNotes(2, upgrade), addNoteEntry(makeNote('concurrent')), initializeNotes(2, upgrade)
    ]);
    expect(upgrade).toHaveBeenCalledTimes(1);
    expect(storedNotes().map((note) => note.id)).toEqual(['concurrent', 'seed', 'legacy']);
    expect(harness.records.get('notesBootstrapVersion')?.value).toBe(2);
    expect(harness.db.transaction).toHaveBeenCalledWith('rw', harness.db.appMeta, expect.any(Function));
  });
});
