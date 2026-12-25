import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { showAppAlert, showAppConfirm } from '../components/AppDialog';
import { focusSearchResult } from '../navigation';
import { getAppMetaValue, setAppMetaValue } from '../db/repositories/appMetaRepo';
import {
  addNoteEntry,
  deleteNoteEntry,
  initializeNotes,
  NotesConflictError,
  reorderNoteEntries,
  updateNoteEntry,
  type NoteEntry
} from '../db/repositories/notesRepo';
import { Rarity } from '../entities/task/types';
import { useLocale, type AppLocale } from '../i18n/appLocale';
import { makeNoteId, noteDrafts, type NoteDraft, type NoteFields } from './noteDrafts';
import { getLocalizedNoteDisplay, LEGACY_NOTES_BOOTSTRAP_SEEDS, NOTES_BOOTSTRAP_SEEDS, noteMatchesSeed } from './noteSeeds';

type NoteSort = 'manual' | 'rarity' | 'createdAt';

const NOTES_SORT_META_KEY = 'notesSortMode';
const NOTES_BOOTSTRAP_VERSION = 2;
const NOTE_SORTS: NoteSort[] = ['manual', 'rarity', 'createdAt'];

const NOTES_COPY = {
  ru: {
    pageTitle: 'Заметки',
    intro: 'Место для мыслей, идей и деталей.',
    sortButton: 'Сортировка',
    sortLabel: 'Сортировка',
    sortLabels: {
      manual: 'Ручная',
      rarity: 'По редкости',
      createdAt: 'По времени создания'
    } satisfies Record<NoteSort, string>,
    addNote: '+ Новая заметка',
    resumeDraft: 'Продолжить черновик',
    draftStorageWarning: 'Черновик может не сохраниться после закрытия вкладки. Сохраните заметку перед выходом.',
    loading: 'Загрузка...',
    empty: 'Пока нет заметок.',
    defaultSummary: 'Без описания',
    emptyBody: 'Пустая заметка',
    collapse: 'Свернуть',
    open: 'Открыть',
    untitled: 'Без названия',
    dragHint: 'Перетащить, чтобы изменить порядок',
    title: 'Название',
    titlePlaceholder: 'Название заметки',
    summary: 'Краткое описание',
    summaryPlaceholder: 'Короткое описание',
    rarity: 'Редкость',
    rarityLabels: {
      common: 'Обычная',
      rare: 'Редкая',
      epic: 'Эпическая',
      legendary: 'Легендарная'
    } satisfies Record<Rarity, string>,
    text: 'Текст',
    textPlaceholder: 'Полный текст заметки',
    saving: 'Сохранение...',
    save: 'Сохранить',
    cancel: 'Отмена',
    edit: 'Изменить',
    deleting: 'Удаление...',
    delete: 'Удалить',
    confirmDiscard: 'Сбросить изменения в текущей заметке?',
    titleRequired: 'Введите название заметки.',
    saveFailed: 'Не удалось сохранить заметку.',
    conflict: 'Заметка изменена или удалена в другой вкладке. Откройте её заново перед изменением.',
    deleteUntitled: 'без названия',
    deleteConfirm: (title: string) => `Удалить заметку "${title}"?`,
    deleteFailed: 'Не удалось удалить заметку.',
    reorderFailed: 'Не удалось изменить порядок заметок.'
  },
  en: {
    pageTitle: 'Notes',
    intro: 'A place for thoughts, ideas, and details.',
    sortButton: 'Sort',
    sortLabel: 'Sort Order',
    sortLabels: {
      manual: 'Manual',
      rarity: 'By rarity',
      createdAt: 'By creation time'
    } satisfies Record<NoteSort, string>,
    addNote: '+ New Note',
    resumeDraft: 'Resume draft',
    draftStorageWarning: 'This draft may be lost when the tab closes. Save the note before leaving.',
    loading: 'Loading...',
    empty: 'No notes yet.',
    defaultSummary: 'No description',
    emptyBody: 'Empty note',
    collapse: 'Collapse',
    open: 'Open',
    untitled: 'Untitled',
    dragHint: 'Drag to reorder',
    title: 'Title',
    titlePlaceholder: 'Note title',
    summary: 'Short Description',
    summaryPlaceholder: 'Short description',
    rarity: 'Rarity',
    rarityLabels: {
      common: 'Common',
      rare: 'Rare',
      epic: 'Epic',
      legendary: 'Legendary'
    } satisfies Record<Rarity, string>,
    text: 'Text',
    textPlaceholder: 'Full note text',
    saving: 'Saving...',
    save: 'Save',
    cancel: 'Cancel',
    edit: 'Edit',
    deleting: 'Deleting...',
    delete: 'Delete',
    confirmDiscard: 'Discard changes in the current note?',
    titleRequired: 'Enter a note title.',
    saveFailed: 'Could not save the note.',
    conflict: 'The note changed or was removed in another tab. Reopen it before making changes.',
    deleteUntitled: 'untitled',
    deleteConfirm: (title: string) => `Delete note "${title}"?`,
    deleteFailed: 'Could not delete the note.',
    reorderFailed: 'Could not reorder notes.'
  }
} satisfies Record<AppLocale, unknown>;

const RARITY_STYLES: Record<Rarity, { border: string; text: string; accent: string }> = {
  common: { border: 'border-l-slate-400', text: 'tm-rarity-text', accent: 'tm-rarity-common' },
  rare: { border: 'border-l-sky-500', text: 'tm-rarity-text', accent: 'tm-rarity-rare' },
  epic: { border: 'border-l-violet-500', text: 'tm-rarity-text', accent: 'tm-rarity-epic' },
  legendary: { border: 'border-l-amber-500', text: 'tm-rarity-text', accent: 'tm-rarity-legendary' }
};

const RARITY_SORT_ORDER: Record<Rarity, number> = {
  common: 0,
  rare: 1,
  epic: 2,
  legendary: 3
};

const normalizeSortMode = (value?: string): NoteSort | undefined => {
  if (value === 'manual' || value === 'rarity' || value === 'createdAt') return value;
  return undefined;
};

export function NotesPage({ studio = false, targetId }: { studio?: boolean; targetId?: string }) {
  const { locale } = useLocale();
  const copy = NOTES_COPY[locale];
  const [notes, setNotes] = useState<NoteEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState(() => noteDrafts.active);
  const [expandedId, setExpandedId] = useState<string | null>(() => targetId ?? noteDrafts.active?.original.id ?? null);
  const editingId = draft?.original.id;
  const [recoverable, setRecoverable] = useState(() => noteDrafts.recoverable());
  const [draftStorageWarning, setDraftStorageWarning] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortMode, setSortMode] = useState<NoteSort>('manual');
  const [sortLoaded, setSortLoaded] = useState(false);
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [dragOverNoteId, setDragOverNoteId] = useState<string | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  const load = async () => {
    setLoading(true);
    const [normalizedNotes, storedSort] = await Promise.all([
      initializeNotes(NOTES_BOOTSTRAP_VERSION, (storedNotes) => {
      let normalizedNotes = storedNotes;
      const baseSortOrder = Date.now();
      const now = new Date().toISOString();
      NOTES_BOOTSTRAP_SEEDS.forEach((seed, index) => {
        if (normalizedNotes.some((note) => noteMatchesSeed(note, seed))) return;
        const legacySeed = LEGACY_NOTES_BOOTSTRAP_SEEDS[index];
        const legacyNoteIndex = legacySeed
          ? normalizedNotes.findIndex((note) => noteMatchesSeed(note, legacySeed))
          : -1;
        if (legacyNoteIndex >= 0) {
          normalizedNotes = normalizedNotes.map((note, noteIndex) =>
            noteIndex === legacyNoteIndex
              ? {
                  ...note,
                  title: seed.title,
                  summary: seed.summary,
                  body: seed.body,
                  rarity: seed.rarity,
                  updatedAt: now
                }
              : note
          );
          return;
        }
        normalizedNotes = [
          {
            id: makeNoteId(),
            title: seed.title,
            summary: seed.summary,
            body: seed.body,
            rarity: seed.rarity,
            sortOrder: baseSortOrder + NOTES_BOOTSTRAP_SEEDS.length - index,
            createdAt: now,
            updatedAt: now
          },
          ...normalizedNotes
        ];
      });
      return normalizedNotes;
      }),
      getAppMetaValue<string>(NOTES_SORT_META_KEY)
    ]);
    setNotes(normalizedNotes);
    const normalizedSort = normalizeSortMode(storedSort);
    if (normalizedSort) setSortMode(normalizedSort);
    setLoading(false);
    setSortLoaded(true);
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!sortOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (!sortMenuRef.current) return;
      if (!sortMenuRef.current.contains(event.target as Node)) {
        setSortOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSortOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [sortOpen]);

  useEffect(() => {
    if (!sortLoaded) return;
    setAppMetaValue(NOTES_SORT_META_KEY, sortMode);
  }, [sortLoaded, sortMode]);

  const sortedNotes = useMemo(() => {
    const getManualSortValue = (note: NoteEntry) =>
      typeof note.sortOrder === 'number'
        ? note.sortOrder
        : Date.parse(note.createdAt ?? '') || 0;
    const getCreatedSortValue = (note: NoteEntry) =>
      Date.parse(note.createdAt ?? '') || 0;
    const getRaritySortValue = (note: NoteEntry) =>
      RARITY_SORT_ORDER[note.rarity ?? 'common'];
    return [...notes].sort((a, b) => {
      if (sortMode === 'rarity') {
        const rarityDelta = getRaritySortValue(b) - getRaritySortValue(a);
        if (rarityDelta !== 0) return rarityDelta;
      }
      if (sortMode === 'createdAt') {
        const createdDelta = getCreatedSortValue(b) - getCreatedSortValue(a);
        if (createdDelta !== 0) return createdDelta;
      }
      return getManualSortValue(b) - getManualSortValue(a);
    });
  }, [notes, sortMode]);

  const resetDraft = () => {
    if (draft) noteDrafts.discard(draft);
    setDraft(null);
    setDraftStorageWarning(false);
    setRecoverable(noteDrafts.recoverable());
  };

  const remember = (next: NoteDraft) => {
    const saved = noteDrafts.remember(next);
    setDraft(saved.draft);
    setDraftStorageWarning(!saved.durable);
  };

  const changeDraft = (patch: Partial<NoteFields>) => {
    if (draft) remember({ ...draft, fields: { ...draft.fields, ...patch } });
  };

  const toggleExpanded = async (noteId: string) => {
    if (editingId === noteId || savingId) return;
    if (editingId && editingId !== noteId) {
      const confirmed = await showAppConfirm(copy.confirmDiscard);
      if (!confirmed) return;
      resetDraft();
    }
    setExpandedId((prev) => (prev === noteId ? null : noteId));
  };

  const startEdit = async (note: NoteEntry, isNew = false) => {
    if (savingId) return;
    if (editingId && editingId !== note.id) {
      const confirmed = await showAppConfirm(copy.confirmDiscard);
      if (!confirmed) return;
      resetDraft();
    }
    const { title, summary, body, rarity } = getLocalizedNoteDisplay(note, locale);
    setDraft({ key: makeNoteId(), original: note, isNew, fields: { title, summary, body, rarity } });
    setExpandedId(note.id);
  };

  const saveEdit = async () => {
    if (!draft || savingId) return;
    const { original, fields } = draft;
    const title = fields.title.trim();
    if (!title) {
      await showAppAlert(copy.titleRequired);
      return;
    }
    const updated: NoteEntry = {
      ...original,
      title,
      summary: fields.summary.trim(),
      body: fields.body.trim(),
      rarity: fields.rarity,
      updatedAt: new Date().toISOString()
    };
    setSavingId(original.id);
    try {
      setNotes(await (draft.isNew ? addNoteEntry(updated) : updateNoteEntry(original, updated)));
      resetDraft();
    } catch (error) {
      await showAppAlert(error instanceof NotesConflictError ? copy.conflict : copy.saveFailed);
      await load();
    } finally {
      setSavingId(null);
    }
  };

  const addNote = () => {
    const now = new Date().toISOString();
    void startEdit({
      id: makeNoteId(), title: '', summary: '', body: '', rarity: 'common',
      sortOrder: Date.now(), createdAt: now, updatedAt: now
    }, true);
  };

  const deleteNote = async (note: NoteEntry) => {
    if (deletingId) return;
    const displayNote = getLocalizedNoteDisplay(note, locale);
    const noteTitle = displayNote.title.trim() || copy.deleteUntitled;
    const confirmed = await showAppConfirm({
      message: copy.deleteConfirm(noteTitle),
      confirmLabel: copy.delete,
      tone: 'danger'
    });
    if (!confirmed) return;
    setDeletingId(note.id);
    try {
      setNotes(await deleteNoteEntry(note));
      if (expandedId === note.id) setExpandedId(null);
      if (editingId === note.id) resetDraft();
    } catch (error) {
      await showAppAlert(error instanceof NotesConflictError ? copy.conflict : copy.deleteFailed);
      await load();
    } finally {
      setDeletingId(null);
    }
  };

  // Keep a new draft, or one for a note removed in another tab, visible until the editor closes.
  const visibleNotes = draft && !sortedNotes.some((note) => note.id === editingId)
    ? [draft.original, ...sortedNotes] : sortedNotes;
  const canReorder = !draft && sortedNotes.length > 1 && sortMode === 'manual';

  const reorderNotes = async (sourceId: string, targetId: string) => {
    const sourceIndex = sortedNotes.findIndex((note) => note.id === sourceId);
    const targetIndex = sortedNotes.findIndex((note) => note.id === targetId);
    if (sourceIndex === -1 || targetIndex === -1) return;
    if (sourceIndex === targetIndex) return;

    const reordered = [...sortedNotes];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);

    const base = Date.now();
    const reorderedWithSort = reordered.map((note, index) => ({
      ...note,
      sortOrder: base - index
    }));

    setDraggingNoteId(null);
    setDragOverNoteId(null);

    try {
      setNotes(await reorderNoteEntries(sortedNotes, reorderedWithSort));
    } catch (error) {
      await showAppAlert(error instanceof NotesConflictError ? copy.conflict : copy.reorderFailed);
      await load();
    }
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, noteId: string) => {
    if (!canReorder) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', noteId);
    setDraggingNoteId(noteId);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, noteId: string) => {
    if (!canReorder || !draggingNoteId) return;
    if (draggingNoteId === noteId) return;
    event.preventDefault();
    setDragOverNoteId(noteId);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>, noteId: string) => {
    if (!canReorder) return;
    event.preventDefault();
    const sourceId = draggingNoteId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId || sourceId === noteId) {
      setDragOverNoteId(null);
      return;
    }
    await reorderNotes(sourceId, noteId);
  };

  const handleDragEnd = () => {
    setDraggingNoteId(null);
    setDragOverNoteId(null);
  };

  return (
    <div className="tm-notes-page tm-studio-native-page min-h-screen">
      <div className="max-w-5xl mx-auto px-2 sm:px-4 py-8">
        <div className="tm-frame tm-reveal space-y-4 p-3 sm:p-6">
          <div className="tm-studio-page-header flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className={studio ? 'tm-title tm-studio-page-title' : 'sr-only'}>{copy.pageTitle}</h1>
              {studio && <p className="tm-studio-page-intro">{copy.intro}</p>}
            </div>
            <div className="tm-notes-actions flex items-center gap-2">
              <div className="relative" ref={sortMenuRef}>
                <button
                  onClick={() => setSortOpen((prev) => !prev)}
                  className="tm-button tm-button-ghost tm-button-sm"
                  aria-haspopup="true"
                  aria-expanded={sortOpen}
                >
                  {copy.sortButton}
                </button>
                {sortOpen ? (
                  <div className="tm-notes-sort-menu absolute right-0 top-full mt-2 tm-panel p-3 z-20 w-64 space-y-2">
                    <label htmlFor="notes-sort" className="text-xs tm-label">
                      {copy.sortLabel}
                    </label>
                    <select
                      id="notes-sort"
                      value={sortMode}
                      onChange={(event) => setSortMode(event.target.value as NoteSort)}
                      className="tm-select text-sm"
                    >
                      {NOTE_SORTS.map((option) => (
                        <option key={option} value={option}>
                          {copy.sortLabels[option]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
              <button
                onClick={addNote}
                className="tm-button tm-button-primary"
                disabled={loading || Boolean(savingId)}
              >
                {copy.addNote}
              </button>
            </div>
          </div>

          {!draft && recoverable.map((entry) => (
            <button key={entry.key} type="button" className="tm-button tm-button-ghost"
              onClick={() => {
                const latest = noteDrafts.recoverable().find((candidate) => candidate.key === entry.key);
                if (latest) {
                  remember(latest);
                  setExpandedId(latest.original.id);
                } else {
                  setRecoverable(noteDrafts.recoverable());
                }
              }}>
              {copy.resumeDraft} · {entry.fields.title || copy.untitled}
            </button>
          ))}
          {draftStorageWarning && <p role="status">{copy.draftStorageWarning}</p>}
          {loading ? (
            <p className="text-amber-200/80">{copy.loading}</p>
          ) : visibleNotes.length === 0 ? (
            <p className="text-amber-200/80">{copy.empty}</p>
          ) : (
            <div className="space-y-3">
              {visibleNotes.map((note) => {
                const displayNote = getLocalizedNoteDisplay(note, locale);
                const isEditing = editingId === note.id;
                const isExpanded = expandedId === note.id || isEditing;
                const isSaving = savingId === note.id;
                const isDeleting = deletingId === note.id;
                const summaryText = displayNote.summary?.trim() || copy.defaultSummary;
                const bodyText = displayNote.body?.trim() || copy.emptyBody;
                const rarityStyle = RARITY_STYLES[note.rarity ?? 'common'];
                const dragEnabled = canReorder && !isEditing && !isSaving && !isDeleting;
                const dragging = draggingNoteId === note.id;
                const dragOver = dragOverNoteId === note.id && draggingNoteId !== note.id;
                const handleToggle = () => {
                  if (dragging) return;
                  toggleExpanded(note.id);
                };
                return (
                  <div
                    key={note.id}
                    className={`tm-card tm-note-card ${rarityStyle.accent} border-l-4 ${rarityStyle.border} px-4 py-3 flex flex-col gap-3 ${
                      dragging ? 'tm-dragging' : ''
                    } ${dragOver ? 'tm-drag-over' : ''}`}
                    onDragOver={(event) => handleDragOver(event, note.id)}
                    onDrop={(event) => handleDrop(event, note.id)}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        ref={note.id === targetId ? focusSearchResult : undefined}
                        className={`tm-drag-handle tm-note-summary-trigger min-w-0 flex-1 ${
                          dragEnabled ? '' : 'tm-drag-disabled'
                        }`}
                        draggable={dragEnabled}
                        onDragStart={(event) => handleDragStart(event, note.id)}
                        onDragEnd={handleDragEnd}
                        onClick={handleToggle}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        aria-controls={`note-body-${note.id}`}
                        aria-label={`${isExpanded ? copy.collapse : copy.open} ${
                          displayNote.title || copy.untitled
                        }`}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            handleToggle();
                          }
                        }}
                        title={dragEnabled ? copy.dragHint : undefined}
                      >
                        <p className="tm-note-title break-words">
                          {displayNote.title || copy.untitled}
                        </p>
                        <p className="text-sm text-amber-200/80 break-words">
                          {summaryText}
                        </p>
                        <p className="text-xs text-amber-200/80">
                          <span className={rarityStyle.text}>{copy.rarityLabels[note.rarity ?? 'common']}</span>
                        </p>
                      </div>
                    </div>
                    <div
                      id={`note-body-${note.id}`}
                      className={`tm-note-body ${isExpanded ? 'tm-note-body-open' : ''}`}
                    >
                      <div className="tm-note-body-inner pt-3 space-y-3">
                        {isEditing && draft ? (
                          <div className="space-y-3">
                            <div>
                              <label className="block text-xs tm-label mb-1">
                                {copy.title}
                              </label>
                              <input
                                value={draft.fields.title}
                                disabled={isSaving}
                                onChange={(event) => changeDraft({ title: event.target.value })}
                                className="tm-input"
                                placeholder={copy.titlePlaceholder}
                              />
                            </div>
                            <div>
                              <label className="block text-xs tm-label mb-1">
                                {copy.summary}
                              </label>
                              <input
                                value={draft.fields.summary}
                                disabled={isSaving}
                                onChange={(event) => changeDraft({ summary: event.target.value })}
                                className="tm-input"
                                placeholder={copy.summaryPlaceholder}
                              />
                            </div>
                            <div>
                              <label className="block text-xs tm-label mb-1">
                                {copy.rarity}
                              </label>
                              <select
                                value={draft.fields.rarity}
                                disabled={isSaving}
                                onChange={(event) => changeDraft({ rarity: event.target.value as Rarity })}
                                className="tm-select"
                              >
                                <option value="common">{copy.rarityLabels.common}</option>
                                <option value="rare">{copy.rarityLabels.rare}</option>
                                <option value="epic">{copy.rarityLabels.epic}</option>
                                <option value="legendary">{copy.rarityLabels.legendary}</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs tm-label mb-1">{copy.text}</label>
                              <textarea
                                value={draft.fields.body}
                                disabled={isSaving}
                                onChange={(event) => changeDraft({ body: event.target.value })}
                                className="tm-input min-h-[120px]"
                                rows={6}
                                placeholder={copy.textPlaceholder}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="tm-stat-note">{bodyText}</div>
                        )}
                        <div className="flex items-center gap-2">
                          {isEditing ? (
                            <>
                              <button
                                onClick={saveEdit}
                                disabled={isSaving}
                                className="tm-button tm-button-primary"
                              >
                                {isSaving ? copy.saving : copy.save}
                              </button>
                              <button
                                onClick={resetDraft}
                                disabled={isSaving}
                                className="tm-button tm-button-ghost"
                              >
                                {copy.cancel}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => startEdit(note)}
                                className="tm-button tm-button-ghost"
                              >
                                {copy.edit}
                              </button>
                              <button
                                onClick={() => deleteNote(note)}
                                disabled={isDeleting}
                                className="tm-button tm-button-danger"
                              >
                                {isDeleting ? copy.deleting : copy.delete}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
