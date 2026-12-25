import type { NoteEntry } from '../db/repositories/notesRepo';

export type NoteFields = Pick<NoteEntry, 'title' | 'summary' | 'body' | 'rarity'>;
export interface NoteDraft {
  key: string;
  original: NoteEntry;
  isNew: boolean;
  fields: NoteFields;
}

const ACTIVE_KEY = 'taskman.notes.activeDraft.v1';
const DRAFT_PREFIX = 'taskman.notes.draft.v1.';

export const makeNoteId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const hasFields = (value: unknown): value is NoteFields & Record<string, unknown> =>
  isRecord(value) && typeof value.title === 'string' && typeof value.summary === 'string' &&
  typeof value.body === 'string' && ['common', 'rare', 'epic', 'legendary'].includes(String(value.rarity));

const parseDraft = (raw: string | null): NoteDraft | null => {
  if (!raw) return null;
  try {
    const draft: unknown = JSON.parse(raw);
    if (!isRecord(draft) || typeof draft.key !== 'string' || !draft.key ||
        typeof draft.isNew !== 'boolean' || !hasFields(draft.fields)) return null;
    const note = draft.original;
    if (!isRecord(note) || !hasFields(note) || typeof note.id !== 'string' ||
        typeof note.createdAt !== 'string' || typeof note.updatedAt !== 'string' ||
        (note.sortOrder !== undefined && typeof note.sortOrder !== 'number')) return null;
    return draft as unknown as NoteDraft;
  } catch {
    return null;
  }
};

// The tab owns its active editor. Local copies can also be recovered after closing the tab.
export class NoteDraftStore {
  private current: NoteDraft | null;
  private localSnapshot: string | null;

  constructor(private session?: Storage, private local?: Storage) {
    try {
      this.current = parseDraft(session?.getItem(ACTIVE_KEY) ?? null);
    } catch {
      this.current = null;
    }
    this.localSnapshot = this.current ? JSON.stringify(this.current) : null;
  }

  get active() { return this.current; }

  recoverable(): NoteDraft[] {
    const drafts: NoteDraft[] = [];
    try {
      if (!this.local) return drafts;
      for (let i = 0; i < this.local.length; i++) {
        const key = this.local.key(i);
        if (!key?.startsWith(DRAFT_PREFIX)) continue;
        const draft = parseDraft(this.local.getItem(key));
        if (draft && key === DRAFT_PREFIX + draft.key) drafts.push(draft);
      }
    } catch { /* The tab can still use its active draft when storage is unavailable. */ }
    return drafts;
  }

  remember(draft: NoteDraft): { draft: NoteDraft; durable: boolean } {
    let durable = false;
    let serialized = JSON.stringify(draft);
    try {
      if (this.local) {
        const stored = this.local.getItem(DRAFT_PREFIX + draft.key);
        // A recovered editor can be open in two tabs. Keep diverging drafts separately.
        if (stored !== null && stored !== this.localSnapshot && stored !== serialized) {
          draft = { ...draft, key: makeNoteId() };
          serialized = JSON.stringify(draft);
        }
        this.local.setItem(DRAFT_PREFIX + draft.key, serialized);
        this.localSnapshot = serialized;
        durable = true;
      }
    } catch { /* Keep the in-memory and session copies when local storage is full. */ }
    this.current = draft;
    try { this.session?.setItem(ACTIVE_KEY, serialized); } catch { /* In-memory fallback. */ }
    return { draft, durable };
  }

  discard(draft: NoteDraft) {
    const serialized = JSON.stringify(draft);
    const isActive = this.current?.key === draft.key && JSON.stringify(this.current) === serialized;
    try {
      const key = DRAFT_PREFIX + draft.key;
      const stored = this.local?.getItem(key);
      if (stored && (stored === serialized || (isActive && stored === this.localSnapshot))) {
        this.local?.removeItem(key);
      }
    } catch { /* Storage may have been disabled while editing. */ }
    if (!isActive) return;
    this.current = null;
    this.localSnapshot = null;
    try { this.session?.removeItem(ACTIVE_KEY); } catch { /* In-memory fallback. */ }
  }
}

const browserStorage = (key: 'localStorage' | 'sessionStorage'): Storage | undefined => {
  try { return window[key]; } catch { return undefined; }
};

export const noteDrafts = new NoteDraftStore(browserStorage('sessionStorage'), browserStorage('localStorage'));
