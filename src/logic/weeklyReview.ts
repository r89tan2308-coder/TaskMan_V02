import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import { compareTaskEventOrder, getLatestTaskEventsByDay, isDoneEvent, isMissedEvent, parseEventTimestamp } from './taskEventHistory';
import { getCurrentPeriodDeadline, getTaskPeriodKey, isSameLocalDate, isTaskAllowedInTodayFlow, startOfLocalWeek } from './taskStatus';

type DayTotals = { tasks: number; missed: number; xp: number };
export type DailyTotals = Map<string, DayTotals>;

export const getLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

// Charts and reviews share one pass. Reconcile targeted undos before grouping by date.
export function buildAnalyticsHistory(events: LedgerEvent[]) {
  const totals: DailyTotals = new Map();
  const latest = new Map<string, LedgerEvent>();
  const add = (event: LedgerEvent, kind: 'tasks' | 'missed' | 'adjustment') => {
    const date = new Date(parseEventTimestamp(event.createdAt));
    if (Number.isNaN(date.getTime())) return;
    const key = getLocalDateKey(date);
    const point = totals.get(key) ?? { tasks: 0, missed: 0, xp: 0 };
    if (kind !== 'adjustment') point[kind]++;
    // As in the charts, earned XP includes adjustments, but excludes penalties and spending.
    if (kind !== 'missed') point.xp += event.deltaXp;
    totals.set(key, point);
  };
  for (const event of getLatestTaskEventsByDay(events)) {
    if (event.taskId) {
      const previous = latest.get(event.taskId);
      if (!previous || compareTaskEventOrder(event, previous) >= 0) latest.set(event.taskId, event);
    }
    if (isDoneEvent(event)) add(event, 'tasks');
    else if (isMissedEvent(event)) add(event, 'missed');
  }
  for (const event of events) {
    if (event.kind === 'adjustment') add(event, 'adjustment');
  }
  return { totals, latest };
}

export const buildDailyTotals = (events: LedgerEvent[]) => buildAnalyticsHistory(events).totals;

export function buildNextWeekPlan(tasks: Task[], latest: Map<string, LedgerEvent>, today: Date) {
  const start = addDays(startOfLocalWeek(today), 7);
  const defaultDeadline = new Date(start);
  defaultDeadline.setHours(18);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    date.setHours(23, 59, 59, 999);
    return date;
  });
  const deadlines: { task: Task; date: Date }[] = [];
  for (const task of tasks) {
    if (task.archived || !task.deadline) continue;
    const last = latest.get(task.id);
    const resolved = last && (isDoneEvent(last) || isMissedEvent(last))
      ? getTaskPeriodKey(task, new Date(parseEventTimestamp(last.createdAt))) : null;
    for (const day of days) {
      const date = getCurrentPeriodDeadline(task, day);
      if (date && isSameLocalDate(date, day) && isTaskAllowedInTodayFlow(task, day) &&
          getTaskPeriodKey(task, day) !== resolved) deadlines.push({ task, date });
    }
  }
  deadlines.sort((a, b) => a.date.getTime() - b.date.getTime());
  return { start, end: days[6], defaultDeadline: defaultDeadline.toISOString(), deadlines };
}

function summarize(totals: DailyTotals, start: Date, length: number) {
  const summary = { tasks: 0, missed: 0, activeDays: 0, xp: 0 };
  const days = Array.from({ length }, (_, index) => {
    const date = addDays(start, index);
    const key = getLocalDateKey(date);
    const point = totals.get(key) ?? { tasks: 0, missed: 0, xp: 0 };
    summary.tasks += point.tasks;
    summary.missed += point.missed;
    summary.xp += point.xp;
    if (point.tasks) summary.activeDays++;
    return { date, key, ...point };
  });
  return { start, end: days[length - 1].date, days, summary };
}

export function buildWeeklyReview(totals: DailyTotals, today: Date, selected: Date | null = null) {
  const currentMonday = startOfLocalWeek(today);
  const selectedMonday = selected ? startOfLocalWeek(selected) : currentMonday;
  const isCurrent = selectedMonday >= currentMonday;
  const monday = isCurrent ? currentMonday : selectedMonday;
  // Compare a partial week to the same weekdays. Calendar arithmetic handles DST.
  const length = isCurrent ? today.getDay() || 7 : 7;
  const next = addDays(monday, 7);
  return {
    isCurrent,
    week: summarize(totals, monday, length),
    previous: summarize(totals, addDays(monday, -7), length),
    // Returning to the current week should follow the calendar after midnight.
    next: next < currentMonday ? next : null
  };
}
