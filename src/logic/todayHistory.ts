import type { Task } from '../entities/task/types';
import type { LedgerEvent } from '../entities/ledger/types';
import { compareTaskEventOrder, getLatestTaskEventsByDay, isDoneEvent, isUndoEvent, parseEventTimestamp } from './taskEventHistory';
import { getTaskPeriodKey, isSameLocalDate } from './taskStatus';

export type TaskCompletion = {
  task: Task;
  eventId: string;
  occurredAt: number;
  xpDelta: number;
};

const completion = (task: Task, event: LedgerEvent, occurredAt: number): TaskCompletion => ({
  task, eventId: event.id, occurredAt, xpDelta: Math.max(0, Math.trunc(event.deltaXp))
});

// A task period always covers whole local days. Resolve reversals once, then
// share the same latest daily events between progress, XP and past completions.
export function buildTodayHistory(tasks: Task[], events: LedgerEvent[], day: Date) {
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const periods = new Map<string, Map<string, LedgerEvent>>();
  const today: TaskCompletion[] = [];
  const history: TaskCompletion[] = [];
  const currentEvents: LedgerEvent[] = [];
  let dailyXp = 0;
  for (const event of getLatestTaskEventsByDay(events)) {
    const task = taskById.get(event.taskId);
    if (!task) continue;
    const time = parseEventTimestamp(event.createdAt);
    const date = new Date(time);
    if (isSameLocalDate(date, day)) {
      if (!isUndoEvent(event)) dailyXp += event.deltaXp;
      if (isDoneEvent(event)) today.push(completion(task, event, time));
    }
    let byPeriod = periods.get(task.id);
    if (!byPeriod) {
      byPeriod = new Map();
      periods.set(task.id, byPeriod);
    }
    const key = getTaskPeriodKey(task, date);
    const previous = byPeriod.get(key);
    if (!previous || compareTaskEventOrder(event, previous) >= 0) byPeriod.set(key, event);
  }
  for (const [id, byPeriod] of periods) {
    const task = taskById.get(id)!;
    const current = byPeriod.get(getTaskPeriodKey(task, day));
    if (current) currentEvents.push(current);
    for (const event of byPeriod.values()) {
      if (!isDoneEvent(event) || event.deltaXp <= 0) continue;
      const time = parseEventTimestamp(event.createdAt);
      if (!isSameLocalDate(new Date(time), day)) history.push(completion(task, event, time));
    }
  }
  const newestFirst = (a: TaskCompletion, b: TaskCompletion) => b.occurredAt - a.occurredAt;
  return { today: today.sort(newestFirst), history: history.sort(newestFirst), currentEvents, dailyXp };
}
