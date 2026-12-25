import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '../entities/task/types';
import { emitElegantSound } from '../features/elegant/elegantSoundEvents';
import { useLocale } from '../i18n/appLocale';
import { TaskConflictError, type TaskUndo, undoTaskAction } from '../services/tasksService';
import { showAppAlert } from './AppDialog';

type TaskNotice = {
  kind: 'created' | 'updated' | 'moved' | 'deleted' | 'reordered' | 'progress' | 'checklist';
  undo: TaskUndo;
};

const messages = {
  ru: {
    created: 'Задача создана', updated: 'Задача изменена', moved: 'Задача перенесена',
    deleted: 'Задача удалена', reordered: 'Порядок изменён', progress: 'Прогресс обновлён',
    checklist: 'Чек-лист обновлён', open: 'Открыть', undo: 'Отменить',
    conflict: 'Отмена невозможна. Данные уже изменились. Список обновлён.',
    failed: 'Не удалось отменить действие.'
  },
  en: {
    created: 'Task created', updated: 'Task updated', moved: 'Task moved',
    deleted: 'Task deleted', reordered: 'Order changed', progress: 'Progress updated',
    checklist: 'Checklist updated', open: 'Open', undo: 'Undo',
    conflict: 'Could not undo because the data changed. The list has been refreshed.',
    failed: 'Could not undo the action.'
  }
};

// Only the latest committed action on this page is available. Never persist task snapshots.
export function useTaskNotice(reload: () => Promise<void>, onNewNotice?: () => void) {
  const [notice, setNotice] = useState<TaskNotice | null>(null);
  const showTaskNotice = (next: TaskNotice | null) => {
    if (next) onNewNotice?.();
    setNotice(next);
  };
  const onTaskSaved = async (undo?: TaskUndo) => {
    if (undo) showTaskNotice({ kind: undo.kind === 'create' ? 'created' : 'updated', undo });
    await reload();
  };
  const dismiss = useCallback(() => setNotice(current => current === notice ? null : current), [notice]);
  return { showTaskNotice, onTaskSaved, noticeProps: notice && { notice, dismiss, reload } };
}

export function TaskActionNotice({ notice, dismiss, reload, destination }: {
  notice: TaskNotice;
  dismiss: () => void;
  reload: () => Promise<void>;
  destination?: (task: Task) => { label: string; open?: () => void };
}) {
  const { locale } = useLocale();
  const copy = messages[locale];
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (busy || paused) return;
    const timeout = window.setTimeout(dismiss, 8000);
    return () => window.clearTimeout(timeout);
  }, [dismiss, busy, paused]);

  const { kind, undo } = notice;
  const changed = undo.kind === 'update' && undo.changes.length === 1 ? undo.changes[0] : undefined;
  const task = undo.kind === 'create' ? undo.task
    : changed && changed.after.bucket !== changed.before.bucket ? changed.after : undefined;
  const queue = task && destination?.(task);

  const revert = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await undoTaskAction(undo);
      emitElegantSound({ type: 'undo' });
      dismiss();
      await reload();
    } catch (error) {
      if (error instanceof TaskConflictError) {
        dismiss();
        await reload();
        await showAppAlert(copy.conflict);
      } else {
        await showAppAlert(copy.failed);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return createPortal(
    <div className="tm-today-feedback-toast tm-task-action-notice" role="status" aria-live="polite"
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
      onPointerEnter={event => { if (event.pointerType === 'mouse') setPaused(true); }}
      onPointerLeave={() => setPaused(false)}>
      <span>{copy[kind]}{queue && ` · ${queue.label}`}</span>
      {queue?.open && <button type="button" disabled={busy} onClick={() => {
        setPaused(false);
        queue.open?.();
      }}>{copy.open}</button>}
      <button type="button" disabled={busy} onClick={revert}>{copy.undo}</button>
    </div>,
    document.getElementById('tm-themed-portal-root') ?? document.body
  );
}
