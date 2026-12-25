import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import { getLatestTaskEventsByDay, isDoneEvent, parseEventTimestamp } from './taskEventHistory';
import { startOfLocalWeek } from './taskStatus';

type QuotaProgress = { done: number; count: number; percent: number; reached: boolean; per: 'week' | 'month' };

export function getTaskQuotaProgress(tasks: Task[], events: LedgerEvent[], date: Date) {
  const result = new Map<string, QuotaProgress>();
  if (!tasks.some(task => task.quota)) return result;

  const weekStart = startOfLocalWeek(date);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
  const monthEnd = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  const weekCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();

  for (const event of getLatestTaskEventsByDay(events)) {
    if (!event.taskId || !isDoneEvent(event)) continue;
    const time = parseEventTimestamp(event.createdAt);
    if (time >= weekStart.getTime() && time < weekEnd.getTime()) {
      weekCounts.set(event.taskId, (weekCounts.get(event.taskId) ?? 0) + 1);
    }
    if (time >= monthStart.getTime() && time < monthEnd.getTime()) {
      monthCounts.set(event.taskId, (monthCounts.get(event.taskId) ?? 0) + 1);
    }
  }

  for (const task of tasks) {
    if (!task.quota) continue;
    const { count: rawCount, per } = task.quota;
    const count = Math.max(1, Math.trunc(rawCount));
    const done = (per === 'week' ? weekCounts : monthCounts).get(task.id) ?? 0;
    result.set(task.id, { count, done, per, percent: Math.min(100, done / count * 100), reached: done >= count });
  }
  return result;
}
