import { describe, expect, it } from 'vitest';
import { NoteDraftStore, type NoteDraft } from './noteDrafts';

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index) => Array.from(values.keys())[index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
    clear: () => values.clear()
  };
}

const initial: NoteDraft = {
  key: 'editor-a',
  isNew: false,
  original: {
    id: 'note', title: 'Saved', summary: '', body: 'Original text', rarity: 'common',
    createdAt: '2026-01-01T10:00:00Z', updatedAt: '2026-01-01T10:00:00Z'
  },
  fields: { title: 'Edited title', summary: 'Summary', body: 'Uncommitted text', rarity: 'epic' }
};

describe('note editor drafts', () => {
  it('restores editor fields and the original snapshot on reload, including new notes', () => {
    for (const isNew of [true, false]) {
      const session = createStorage();
      const local = createStorage();
      const draft = { ...initial, isNew };
      new NoteDraftStore(session, local).remember(draft);
      const reloaded = new NoteDraftStore(session, local);
      expect(reloaded.active).toEqual(draft);
      reloaded.discard(draft);
      expect(new NoteDraftStore(session, local).active).toBeNull();
      expect(new NoteDraftStore(createStorage(), local).recoverable()).toEqual([]);
    }
  });

  it('offers closed-tab drafts for explicit recovery in a fresh tab', () => {
    const local = createStorage();
    new NoteDraftStore(createStorage(), local).remember(initial);
    const freshTab = new NoteDraftStore(createStorage(), local);
    expect(freshTab.active).toBeNull();
    expect(freshTab.recoverable()).toEqual([initial]);
    freshTab.remember(initial);
    expect(freshTab.active).toEqual(initial);
    freshTab.discard(initial);
    expect(freshTab.recoverable()).toEqual([]);
  });

  it('preserves diverging changes to the same recovered draft in two tabs', () => {
    const local = createStorage();
    const first = new NoteDraftStore(createStorage(), local);
    const second = new NoteDraftStore(createStorage(), local);
    first.remember(initial);
    second.remember(initial);
    const edited = { ...initial, fields: { ...initial.fields, body: 'First tab' } };
    first.remember(edited);
    second.discard(initial);
    expect(first.recoverable()).toEqual([edited]);
    const other = second.remember({ ...initial, fields: { ...initial.fields, body: 'Second tab' } }).draft;
    expect(other.key).not.toBe(edited.key);
    expect(first.recoverable()).toEqual([edited, other]);
    first.discard(edited);
    expect(second.recoverable()).toEqual([other]);
  });

  it('keeps an in-memory editor and session recovery if local writes fail', () => {
    const local = createStorage();
    local.setItem = () => { throw new Error('Storage full'); };
    const session = createStorage();
    const store = new NoteDraftStore(session, local);
    expect(store.remember(initial).durable).toBe(false);
    expect(store.active).toEqual(initial);
    expect(new NoteDraftStore(session, local).active).toEqual(initial);
  });

  it('removes the last durable copy on cancel after a later edit exceeds available space', () => {
    const local = createStorage();
    const store = new NoteDraftStore(createStorage(), local);
    store.remember(initial);
    local.setItem = () => { throw new Error('Storage full'); };
    const edited = store.remember({ ...initial, fields: { ...initial.fields, body: 'Later edit' } });
    expect(edited.durable).toBe(false);
    store.discard(edited.draft);
    expect(store.recoverable()).toEqual([]);
  });

  it('ignores malformed storage and unrelated keys', () => {
    const session = createStorage();
    const local = createStorage();
    session.setItem('taskman.notes.activeDraft.v1', 'bad json');
    local.setItem('taskman.notes.draft.v1.invalid', JSON.stringify({ ...initial, original: null }));
    local.setItem('other.key', JSON.stringify(initial));
    const store = new NoteDraftStore(session, local);
    expect(store.active).toBeNull();
    expect(store.recoverable()).toEqual([]);
  });
});
