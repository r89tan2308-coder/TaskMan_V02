import type { LedgerEvent } from '../entities/ledger/types';

export const parseEventTimestamp = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string') return NaN;
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) return parsed;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : NaN;
};

export const isUndoEvent = (event: LedgerEvent) =>
  event.note === 'TASK_UNDO' || event.note === 'undo' || event.meta?.eventType === 'TASK_UNDO';

export const isMissedEvent = (event: LedgerEvent) =>
  event.note === 'TASK_MISSED' || event.meta?.eventType === 'TASK_MISSED';

export const isDoneEvent = (event: LedgerEvent) =>
  !isUndoEvent(event) && !isMissedEvent(event) &&
  (event.note === 'TASK_DONE' || event.meta?.eventType === 'TASK_DONE' || event.deltaXp > 0);

const eventSequence = (event: LedgerEvent) => {
  const value = event.meta?.sequence;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

// Sequence disambiguates writes in the same millisecond, whose IndexedDB order is by ID.
export const compareTaskEventOrder = (left: LedgerEvent, right: LedgerEvent) => {
  const timeDifference = parseEventTimestamp(left.createdAt) - parseEventTimestamp(right.createdAt);
  return timeDifference || eventSequence(left) - eventSequence(right);
};

/** Both endpoints of a reversal, for a single task. Old undos have no explicit target. */
export function linkedUndoIds(taskEvents: LedgerEvent[]): Set<string> {
  const linked = new Set<string>();
  const completed: string[] = [];
  for (const event of [...taskEvents].sort(compareTaskEventOrder)) {
    if (isDoneEvent(event)) completed.push(event.id);
    if (!isUndoEvent(event)) continue;
    const explicit = event.meta?.reversesEventId;
    let target = typeof explicit === 'string' && explicit ? explicit : undefined;
    if (!target) {
      while (completed.length && linked.has(completed[completed.length - 1])) completed.pop();
      target = completed.pop();
    }
    if (target) {
      linked.add(event.id);
      linked.add(target);
    }
  }
  return linked;
}

/**
 * Resolve targeted reversals before filtering by date/period. These events are a
 * read-only view: the ledger and its XP deltas remain unchanged. Legacy untargeted
 * undo events retain their original period-reset behavior.
 */
export const reconcileTaskEvents = (events: LedgerEvent[]): LedgerEvent[] => {
  const taskEvents = events.filter((event) =>
    event.kind === 'task' && event.taskId && Number.isFinite(parseEventTimestamp(event.createdAt))
  );
  const byId = new Map(taskEvents.map((event) => [event.id, event]));
  const reversed = new Set<string>();
  for (const event of taskEvents) {
    if (!isUndoEvent(event)) continue;
    const targetId = event.meta?.reversesEventId;
    if (typeof targetId !== 'string' || !targetId) continue;
    const target = byId.get(targetId);
    if (target?.taskId === event.taskId && isDoneEvent(target)) reversed.add(targetId);
  }
  return taskEvents.filter((event) => {
    if (reversed.has(event.id)) return false;
    const targetId = event.meta?.reversesEventId;
    // A targeted undo belongs to its target, never to another completion on its own date.
    return !(isUndoEvent(event) && typeof targetId === 'string' && targetId);
  });
};

export const getLatestTaskEventsByDay = (events: LedgerEvent[]): LedgerEvent[] => {
  const latest = new Map<string, LedgerEvent>();
  for (const event of reconcileTaskEvents(events)) {
    const date = new Date(parseEventTimestamp(event.createdAt));
    const key = JSON.stringify([event.taskId, date.getFullYear(), date.getMonth(), date.getDate()]);
    const previous = latest.get(key);
    if (!previous || compareTaskEventOrder(event, previous) >= 0) latest.set(key, event);
  }
  return [...latest.values()];
};
