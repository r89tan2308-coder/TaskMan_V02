import { db } from '../index';
import type { Rarity } from '../../entities/task/types';
import { getAppMetaValue, setAppMetaValue } from './appMetaRepo';

export interface NoteEntry {
  id: string;
  title: string;
  summary: string;
  body: string;
  rarity: Rarity;
  sortOrder?: number;
  createdAt: string;
  updatedAt: string;
}

type NotesPayload = { notes: NoteEntry[] };
const NOTES_KEY = 'notes';
const BOOTSTRAP_KEY = 'notesBootstrapVersion';

export class NotesConflictError extends Error {
  constructor() {
    super('The note changed or was removed. Reopen it before making changes.');
    this.name = 'NotesConflictError';
  }
}

const normalizeNotes = (value?: NotesPayload | NoteEntry[]): NoteEntry[] => {
  const list = Array.isArray(value) ? value : value?.notes;
  if (!Array.isArray(list)) return [];
  return list.map((note) => {
    const createdAt = typeof note.createdAt === 'string' && note.createdAt
      ? note.createdAt : new Date().toISOString();
    return {
      ...note,
      title: typeof note.title === 'string' ? note.title : '',
      summary: typeof note.summary === 'string' ? note.summary : '',
      body: typeof note.body === 'string' ? note.body : '',
      rarity: note.rarity === 'rare' || note.rarity === 'epic' || note.rarity === 'legendary'
        ? note.rarity : 'common',
      createdAt,
      updatedAt: typeof note.updatedAt === 'string' && note.updatedAt ? note.updatedAt : createdAt,
      sortOrder: typeof note.sortOrder === 'number' ? note.sortOrder : Date.parse(createdAt) || 0
    };
  });
};

const readNotes = async () => normalizeNotes(await getAppMetaValue<NotesPayload | NoteEntry[]>(NOTES_KEY));

const noteFields: (keyof NoteEntry)[] = [
  'id', 'title', 'summary', 'body', 'rarity', 'sortOrder', 'createdAt', 'updatedAt'
];

const requireUnchanged = (notes: NoteEntry[], expected: NoteEntry): NoteEntry => {
  const matches = notes.filter((note) => note.id === expected.id);
  const current = matches[0];
  if (matches.length !== 1 || noteFields.some((key) => current[key] !== expected[key])) {
    throw new NotesConflictError();
  }
  return current;
};

const mutateNotes = (mutate: (notes: NoteEntry[]) => NoteEntry[]): Promise<NoteEntry[]> =>
  db.transaction('rw', db.appMeta, async () => {
    const next = mutate(await readNotes());
    await setAppMetaValue(NOTES_KEY, { notes: next });
    return next;
  });

// Seed migration and its version marker share the same transaction as the notes read.
export const initializeNotes = (
  version: number,
  upgrade: (notes: NoteEntry[]) => NoteEntry[]
): Promise<NoteEntry[]> => db.transaction('rw', db.appMeta, async () => {
  const notes = await readNotes();
  const storedVersion = await getAppMetaValue<number>(BOOTSTRAP_KEY);
  if (typeof storedVersion === 'number' && storedVersion >= version) return notes;
  const next = upgrade(notes);
  await setAppMetaValue(NOTES_KEY, { notes: next });
  await setAppMetaValue(BOOTSTRAP_KEY, version);
  return next;
});

export const addNoteEntry = (note: NoteEntry) => mutateNotes((notes) => {
  if (notes.some((current) => current.id === note.id)) throw new NotesConflictError();
  return [note, ...notes];
});

export const updateNoteEntry = (expected: NoteEntry, updated: NoteEntry) => mutateNotes((notes) => {
  requireUnchanged(notes, expected);
  return notes.map((note) => note.id === expected.id ? { ...updated, id: expected.id } : note);
});

export const deleteNoteEntry = (expected: NoteEntry) => mutateNotes((notes) => {
  requireUnchanged(notes, expected);
  return notes.filter((note) => note.id !== expected.id);
});

export const reorderNoteEntries = (expected: NoteEntry[], reordered: NoteEntry[]) => mutateNotes((notes) => {
  for (const note of expected) requireUnchanged(notes, note);
  const sortById = new Map(reordered.map((note) => [note.id, note.sortOrder]));
  // Preserve notes added by another tab, and never copy stale note contents during a reorder.
  return notes.map((note) => sortById.has(note.id) ? { ...note, sortOrder: sortById.get(note.id) } : note);
});
