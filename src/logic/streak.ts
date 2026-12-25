import { LedgerEvent } from '../entities/ledger/types';
import { StreakPeriod, StreakRule, StreakState } from '../entities/streak/types';
import {
  compareTaskEventOrder,
  isDoneEvent as taskEventIsDone,
  parseEventTimestamp,
  reconcileTaskEvents
} from './taskEventHistory';

const DAY_MS = 24 * 60 * 60 * 1000;

type PeriodKeyInfo = { key: string; order: number };

function localCalendarDay(date: Date): number {
  // Calendar-day ordinals stay consecutive through 23- and 25-hour local days.
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function periodStepDays(period: StreakPeriod): number {
  if (period.kind === 'daily') return 1;
  if (period.kind === 'weekly') return 7;
  return period.lengthDays;
}

function dailyKey(date: Date): { key: string; order: number } {
  const order = localCalendarDay(date);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return { key: `${y}-${m}-${d}`, order };
}

function isoWeek(date: Date): { year: number; week: number; startDay: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  // ISO week: shift to Thursday
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY_MS + 1) / 7);
  return { year: d.getUTCFullYear(), week, startDay: d.getTime() / DAY_MS - 3 };
}

function weeklyKey(date: Date): { key: string; order: number } {
  const { year, week, startDay } = isoWeek(date);
  const key = `${year}-W${String(week).padStart(2, '0')}`;
  return { key, order: startDay };
}

function customKey(date: Date, period: StreakPeriod): { key: string; order: number } {
  const day = localCalendarDay(date);
  const stepDays = periodStepDays(period);
  const order = Math.floor(day / stepDays) * stepDays;
  return { key: `custom-${order}`, order };
}

function periodKey(date: Date, period: StreakPeriod): PeriodKeyInfo {
  if (period.kind === 'daily') return dailyKey(date);
  if (period.kind === 'weekly') return weeklyKey(date);
  return customKey(date, period);
}

function countCurrentQualifiedPeriods(
  entriesByOrder: Map<number, { count: number }>,
  referenceOrder: number,
  stepDays: number,
  required: number
) {
  let cursorOrder = referenceOrder;
  const referenceEntry = entriesByOrder.get(referenceOrder);
  if (!referenceEntry || referenceEntry.count < required) {
    cursorOrder -= stepDays;
  }

  let currentCount = 0;
  while (true) {
    const entry = entriesByOrder.get(cursorOrder);
    if (!entry || entry.count < required) break;
    currentCount += 1;
    cursorOrder -= stepDays;
  }

  return currentCount;
}

export function computeStreak(
  events: LedgerEvent[],
  period: StreakPeriod,
  rule: StreakRule,
  referenceDate = new Date()
): StreakState {
  // Streak считается только по task-событиям (логирование задач), не по наградам/импорту.
  const taskEvents = reconcileTaskEvents(events);

  if (!taskEvents.length) {
    return {
      currentCount: 0,
      bestCount: 0,
      period,
      rule
    };
  }

  const latestByPeriodTask = new Map<
    string,
    {
      periodKey: string;
      order: number;
      timestamp: number;
      completed: boolean;
      createdAt: string;
      event: LedgerEvent;
    }
  >();
  const stepDays = periodStepDays(period);

  for (const event of taskEvents) {
    if (!event.taskId) continue;
    const ts = parseEventTimestamp(event.createdAt);
    if (Number.isNaN(ts)) continue;
    const date = new Date(ts);
    const keyInfo = periodKey(date, period);
    const latestKey = `${keyInfo.key}:${event.taskId}`;
    const existing = latestByPeriodTask.get(latestKey);
    if (!existing || compareTaskEventOrder(event, existing.event) >= 0) {
      latestByPeriodTask.set(latestKey, {
        periodKey: keyInfo.key,
        order: keyInfo.order,
        timestamp: ts,
        completed: taskEventIsDone(event),
        createdAt: event.createdAt,
        event
      });
    }
  }

  const counts = new Map<string, { count: number; order: number }>();
  let lastCompletedAt = '';
  let lastCompletedTimestamp = NaN;

  for (const entry of latestByPeriodTask.values()) {
    if (!entry.completed) continue;
    const existing = counts.get(entry.periodKey);
    counts.set(entry.periodKey, {
      count: (existing?.count ?? 0) + 1,
      order: entry.order
    });

    if (
      !lastCompletedAt ||
      Number.isNaN(lastCompletedTimestamp) ||
      entry.timestamp > lastCompletedTimestamp
    ) {
      lastCompletedAt = entry.createdAt;
      lastCompletedTimestamp = entry.timestamp;
    }
  }

  const entries = Array.from(counts.entries()).map(([key, value]) => ({ key, ...value }));
  entries.sort((a, b) => b.order - a.order);

  const required = rule.requiredCountPerPeriod;
  const entriesByOrder = new Map(entries.map((entry) => [entry.order, entry]));
  const referenceOrder = periodKey(referenceDate, period).order;
  const currentCount = countCurrentQualifiedPeriods(
    entriesByOrder,
    referenceOrder,
    stepDays,
    required
  );

  let bestCount = 0;
  for (let i = 0; i < entries.length; i++) {
    let length = 0;
    let cursorOrder = entries[i].order;
    for (let j = i; j < entries.length; j++) {
      const entry = entries[j];
      if (entry.order === cursorOrder && entry.count >= required) {
        length += 1;
        cursorOrder -= stepDays;
      } else if (entry.order < cursorOrder) {
        // once we passed the expected cursor, break inner loop
        break;
      }
    }
    if (length > bestCount) bestCount = length;
  }

  return {
    currentCount,
    bestCount,
    period,
    rule,
    lastEventAt: lastCompletedAt || undefined
  };
}

export function computeTaskDailyStreak(
  events: LedgerEvent[],
  taskId: string,
  referenceDate = new Date()
): StreakState {
  const period: StreakPeriod = { kind: 'daily' };
  const rule: StreakRule = { requiredCountPerPeriod: 1 };
  const taskEvents = reconcileTaskEvents(events).filter((event) => event.taskId === taskId);

  if (!taskEvents.length) {
    return {
      currentCount: 0,
      bestCount: 0,
      period,
      rule
    };
  }

  const latestByDay = new Map<
    string,
    { order: number; timestamp: number; completed: boolean; createdAt: string; event: LedgerEvent }
  >();

  for (const event of taskEvents) {
    const timestamp = parseEventTimestamp(event.createdAt);
    if (Number.isNaN(timestamp)) continue;
    const date = new Date(timestamp);
    const dayInfo = dailyKey(date);
    const completed = taskEventIsDone(event);
    const existing = latestByDay.get(dayInfo.key);

    if (!existing || compareTaskEventOrder(event, existing.event) >= 0) {
      latestByDay.set(dayInfo.key, {
        order: dayInfo.order,
        timestamp,
        completed,
        createdAt: event.createdAt,
        event
      });
    }

  }

  let lastCompletedAt = '';
  let lastCompletedTimestamp = NaN;
  for (const entry of latestByDay.values()) {
    if (!entry.completed) continue;
    if (
      !lastCompletedAt ||
      Number.isNaN(lastCompletedTimestamp) ||
      entry.timestamp > lastCompletedTimestamp
    ) {
      lastCompletedAt = entry.createdAt;
      lastCompletedTimestamp = entry.timestamp;
    }
  }

  const entries = Array.from(latestByDay.values()).sort((left, right) => right.order - left.order);
  const entriesByOrder = new Map(entries.map((entry) => [entry.order, entry]));
  const referenceOrder = dailyKey(referenceDate).order;
  let currentCount = 0;
  let expectedOrder = referenceOrder;
  const referenceEntry = entriesByOrder.get(referenceOrder);

  if (!referenceEntry) {
    expectedOrder -= 1;
  } else if (!referenceEntry.completed) {
    expectedOrder = NaN;
  }

  while (Number.isFinite(expectedOrder)) {
    const entry = entriesByOrder.get(expectedOrder);
    if (!entry || !entry.completed) break;
    currentCount += 1;
    expectedOrder -= 1;
  }

  let bestCount = 0;
  for (let index = 0; index < entries.length; index += 1) {
    if (!entries[index].completed) continue;
    let length = 1;
    let expectedOrder = entries[index].order - 1;
    for (let innerIndex = index + 1; innerIndex < entries.length; innerIndex += 1) {
      const entry = entries[innerIndex];
      if (entry.order !== expectedOrder || !entry.completed) break;
      length += 1;
      expectedOrder -= 1;
    }
    if (length > bestCount) bestCount = length;
  }

  return {
    currentCount,
    bestCount,
    period,
    rule,
    lastEventAt: lastCompletedAt || undefined
  };
}
