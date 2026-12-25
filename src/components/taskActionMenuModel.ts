import type { TaskMoveTargets } from '../logic/taskReorder';

export type TaskMenuAction = 'details' | 'focus' | 'plan' | 'log-date' | 'calendar' | 'edit' | 'up' | 'down' | 'skip' | 'delete';

export interface TaskMenuCopy {
  details: string;
  focus?: string;
  plan: string;
  logAtDate: string;
  calendarAction: string;
  edit: string;
  moveUp: string;
  moveDown: string;
  skip: string;
  delete: string;
  deleting: string;
}

/** Native and Studio cards share this order and the same eligibility decision. */
export function taskMenuItems(copy: TaskMenuCopy, options: {
  busy: boolean; deleting: boolean; showPenaltyAction: boolean;
  moveTargets?: TaskMoveTargets;
}) {
  const items: { id: TaskMenuAction; label: string; danger?: boolean; disabled: boolean }[] = [
    { id: 'details', label: copy.details, disabled: options.busy },
    ...(copy.focus ? [{ id: 'focus' as const, label: copy.focus, disabled: options.busy }] : []),
    { id: 'plan', label: copy.plan, disabled: options.busy },
    { id: 'log-date', label: copy.logAtDate, disabled: options.busy },
    { id: 'calendar', label: copy.calendarAction, disabled: options.busy },
    { id: 'edit', label: copy.edit, disabled: options.busy }
  ];
  if (options.moveTargets) {
    items.push(
      { id: 'up', label: copy.moveUp, disabled: options.busy || !options.moveTargets.up },
      { id: 'down', label: copy.moveDown, disabled: options.busy || !options.moveTargets.down }
    );
  }
  if (options.showPenaltyAction) items.push({ id: 'skip', label: copy.skip, danger: true, disabled: options.busy });
  items.push({ id: 'delete', label: options.deleting ? copy.deleting : copy.delete, danger: true, disabled: options.busy });
  return items;
}

export type TaskMenuHandlers<T> = Record<TaskMenuAction, (task: T) => void>;

/** A history card is not an active-today action, even when its task recurs today. */
export function canStudioTaskMenuSkip(taskId: string, completedOrigin: boolean, activeToday: readonly { id: string }[]) {
  return !completedOrigin && activeToday.some((task) => task.id === taskId);
}

export function runTaskMenuAction<T>(action: TaskMenuAction, task: T, handlers: TaskMenuHandlers<T>) {
  handlers[action](task);
}

export interface TaskMenuAnchor { left: number; right: number; top: number; bottom: number }
export interface TaskMenuViewport { left: number; top: number; width: number; height: number }

/** Client coordinates, including the visual viewport while a mobile keyboard is open. */
export function fitTaskActionMenu(anchor: TaskMenuAnchor, viewport: TaskMenuViewport, measuredHeight = 320) {
  const finite = (value: number, fallback: number) => Number.isFinite(value) ? value : fallback;
  const viewportLeft = finite(viewport.left, 0);
  const viewportTop = finite(viewport.top, 0);
  const viewportWidth = Math.max(1, finite(viewport.width, 320));
  const viewportHeight = Math.max(1, finite(viewport.height, 568));
  const gutter = Math.min(16, viewportWidth / 4, viewportHeight / 4);
  const width = Math.min(220, viewportWidth - gutter * 2);
  const maxHeight = viewportHeight - gutter * 2;
  const height = Math.min(Math.max(1, finite(measuredHeight, 320)), maxHeight);
  const minLeft = viewportLeft + gutter;
  const minTop = viewportTop + gutter;
  const right = finite(anchor.right, minLeft + width);
  const bottom = finite(anchor.bottom, minTop);
  const top = finite(anchor.top, minTop);
  const preferredTop = bottom + 6 + height <= viewportTop + viewportHeight - gutter ? bottom + 6 : top - height - 6;
  return {
    left: Math.max(minLeft, Math.min(right - width, viewportLeft + viewportWidth - width - gutter)),
    top: Math.max(minTop, Math.min(preferredTop, viewportTop + viewportHeight - height - gutter)),
    width,
    maxHeight
  };
}
