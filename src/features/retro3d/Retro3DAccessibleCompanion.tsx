import { useMemo } from 'react';
import { getRetro3DCopy } from '../../i18n/retro3d';
import { useLocale } from '../../i18n/appLocale';
import type {
  Retro3DAction,
  Retro3DActionIntent,
  Retro3DAriaLabels,
  Retro3DQueue,
  Retro3DTodayBinding
} from './types';
import { STUDIO_ROUTES } from './studioLayout';
import { studioCompletedRows } from './studioCompletedRows';

const QUEUES: readonly Retro3DQueue[] = ['today', 'inbox', 'next', 'backlog'];

export interface Retro3DAccessibleCompanionProps {
  binding: Retro3DTodayBinding;
  onAction: (action: Retro3DAction) => void;
  labels?: Partial<Retro3DAriaLabels>;
  className?: string;
  id?: string;
  enableTaskEditing?: boolean;
  onOpenNativeTasks?: () => void;
  interactionBlocked?: boolean;
}

function dispatchFromKeyboard(
  intent: Retro3DActionIntent,
  onAction: (action: Retro3DAction) => void,
  objectName: string
) {
  onAction({
    ...intent,
    objectName,
    pointer: { clientX: 0, clientY: 0 }
  } as Retro3DAction);
}

export function Retro3DAccessibleCompanion({
  binding,
  onAction: requestedAction,
  labels,
  className = '',
  id,
  enableTaskEditing = false,
  onOpenNativeTasks,
  interactionBlocked = false
}: Retro3DAccessibleCompanionProps) {
  const onAction = (action: Retro3DAction) => { if (!interactionBlocked) requestedAction(action); };
  const localized = getRetro3DCopy(useLocale().locale);
  const copy = useMemo(
    () => ({ ...localized.a11y, ...labels }),
    [labels, localized]
  );
  const progress = Math.min(100, Math.max(0, Math.round(binding.progressPercent)));
  const progressText = copy.progressValue(
    binding.completedCount,
    binding.totalCount,
    progress
  );

  return (
    <section
      id={id}
      className={`tm-retro3d-a11y-companion ${className}`.trim()}
      aria-label={copy.region}
      data-retro3d-a11y-companion="true"
      aria-disabled={interactionBlocked || undefined}
    >
      <div
        role="progressbar"
        aria-label={copy.dayProgress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        aria-valuetext={progressText}
      >
        <span>{progressText}</span>
        <span>
          {binding.dateLabel}: +{Math.max(0, Math.round(binding.dailyXp.earned))} XP
          {' / '}
          {Math.max(0, Math.round(binding.dailyXp.available))} XP
        </span>
      </div>

      <nav aria-label={copy.navigation}>
        {STUDIO_ROUTES.map((route) => (
          <button
            key={route}
            type="button"
            onClick={() =>
              dispatchFromKeyboard(
                { type: 'navigate', route },
                onAction,
                `ARIA_Nav_${route}`
              )
            }
          >
            {localized.routeLabels[route]}
          </button>
        ))}
      </nav>

      <div role="group" aria-label={copy.queues}>
        {QUEUES.map((queue) => (
          <button
            key={queue}
            type="button"
            aria-pressed={binding.activeQueue === queue}
            onClick={() =>
              dispatchFromKeyboard(
                { type: 'set-queue', queue },
                onAction,
                `ARIA_Queue_${queue}`
              )
            }
          >
            {localized.queueLabels[queue]} ({Math.max(0, Math.round(binding.queueCounts[queue]))})
          </button>
        ))}
      </div>

      <div role="group" aria-label={copy.tasks}>
        {binding.tasks.map((task) => (
          <div key={task.id} data-selected={binding.selectedTaskId === task.id || undefined}>
            <button
              type="button"
              disabled={task.disabled}
              aria-pressed={binding.selectedTaskId === task.id}
              onClick={() =>
                dispatchFromKeyboard(
                  { type: 'select-task', taskId: task.id },
                  onAction,
                  `ARIA_Task_${task.id}`
                )
              }
            >
              {copy.selectTask(task.title)}
            </button>
            {enableTaskEditing ? <button
              type="button"
              disabled={task.disabled || task.pending}
              onClick={() => dispatchFromKeyboard(
                { type: 'edit-task', taskId: task.id }, onAction, `ARIA_TaskEdit_${task.id}`
              )}
            >
              {localized.locale === 'ru' ? 'Редактировать' : 'Edit'}: {task.title}
            </button> : null}
            <button type="button" aria-haspopup="menu" disabled={task.disabled || task.pending || task.presentationHeld || task.undoPending}
              onClick={() => dispatchFromKeyboard({ type: 'open-task-menu', taskId: task.id, completed: Boolean(task.completed) },
                onAction, `ARIA_TaskMenu_${task.id}`)}>
              {localized.a11y.taskMenu(task.title)}
            </button>
            <button
              type="button"
              disabled={task.disabled || task.pending || task.completed}
              onClick={() =>
                dispatchFromKeyboard(
                  { type: 'complete-task', taskId: task.id },
                  onAction,
                  `ARIA_TaskComplete_${task.id}`
                )
              }
            >
              {copy.completeTask(task.title)}
            </button>
          </div>
        ))}
        {studioCompletedRows(binding).map((task) => (
          <div key={`${task.id}:${task.completionEventId ?? 'completed'}`}>
            <button
              type="button"
              disabled={task.disabled}
              onClick={() =>
                dispatchFromKeyboard(
                  { type: 'select-task', taskId: task.id },
                  onAction,
                  `ARIA_CompletedTask_${task.id}`
                )
              }
            >
              {copy.selectTask(task.title)} — {localized.a11y.completedSuffix}
            </button>
            <button type="button" aria-haspopup="menu" disabled={task.disabled || task.pending || task.presentationHeld || task.undoPending}
              onClick={() => dispatchFromKeyboard({ type: 'open-task-menu', taskId: task.id, completed: true },
                onAction, `ARIA_TaskMenu_${task.id}`)}>
              {localized.a11y.taskMenu(task.title)}
            </button>
            {task.completionEventId ? <button type="button"
              disabled={!task.canUndo || task.disabled || task.undoPending}
              onClick={() => dispatchFromKeyboard({ type: 'undo-completion', taskId: task.id,
                eventId: task.completionEventId! }, onAction, `ARIA_Undo_${task.completionEventId}`)}>
              {localized.a11y.undoCompletion(task.title)}
            </button> : null}
          </div>
        ))}
      </div>

      <div role="group" aria-label={localized.a11y.actions}>
        {onOpenNativeTasks ? <button type="button" onClick={() => { if (!interactionBlocked) onOpenNativeTasks(); }}>
          {localized.locale === 'ru' ? 'Обычный список · все действия' : 'Task list · all actions'}
        </button> : null}
        <button
          type="button"
          onClick={() =>
            dispatchFromKeyboard({ type: 'create-task' }, onAction, 'ARIA_AddTask')
          }
        >
          {copy.createTask}
        </button>
        <button
          type="button"
          onClick={() =>
            dispatchFromKeyboard({ type: 'open-filters' }, onAction, 'ARIA_Filters')
          }
        >
          {copy.filters}
        </button>
        <button
          type="button"
          onClick={() =>
            dispatchFromKeyboard({ type: 'open-rewards' }, onAction, 'ARIA_Rewards')
          }
        >
          {copy.reward}
        </button>
        <button
          type="button"
          onClick={() =>
            dispatchFromKeyboard({ type: 'open-next' }, onAction, 'ARIA_OpenNext')
          }
        >
          {copy.openNext}
        </button>
      </div>

      <p className="tm-retro3d-a11y-live" aria-live="polite" aria-atomic="true">
        {progressText}
      </p>
    </section>
  );
}
