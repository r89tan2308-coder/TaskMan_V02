import { describe, expect, it } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import { buildAnalyticsHistory, buildDailyTotals, buildNextWeekPlan, buildWeeklyReview, getLocalDateKey } from './weeklyReview';

const date = (day: number, hour = 12) => new Date(2026, 4, day, hour);
const done = (id: string, day: number, changes: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id, taskId: id, kind: 'task', createdAt: date(day).toISOString(),
  deltaXp: 4, note: 'TASK_DONE', ...changes
});

describe('weekly review', () => {
  it('plans next Monday at local time and lists open deadlines in order through Sunday', () => {
    const task = (id: string, day: number, fields: Partial<Task> = {}): Task => ({
      id, title: id, rarity: 'common', periodicity: 'one-time', bucket: 'next',
      createdAt: date(4).toISOString(), updatedAt: date(4).toISOString(),
      deadline: date(day).toISOString(), ...fields
    });
    const { latest } = buildAnalyticsHistory([
      done('complete', 5), done('repeating', 4), done('restored', 4),
      done('undo', 5, { taskId: 'restored', note: 'TASK_UNDO', meta: { reversesEventId: 'restored' } })
    ]);
    const plan = buildNextWeekPlan([
      task('last', 17), task('restored', 12), task('complete', 14),
      task('repeating', 4, { periodicity: 'weekly' }),
      task('archived', 13, { archived: true }), task('later', 18), task('today', 6),
      task('weekend', 6, { periodicity: 'daily', allowedWeekdays: [6] })
    ], latest, date(6));
    expect(plan.defaultDeadline).toBe(date(11, 18).toISOString());
    expect(plan.deadlines.map(({ task, date }) => [task.id, date.getDate()])).toEqual([
      ['repeating', 11], ['restored', 12], ['weekend', 16], ['last', 17]
    ]);
    expect(buildNextWeekPlan([], latest, date(10)).defaultDeadline).toBe(plan.defaultDeadline);
    expect(buildNextWeekPlan([], latest, date(11)).defaultDeadline).toBe(date(18, 18).toISOString());
  });

  it('compares the elapsed weekdays, including multiple tasks on one day and a recurring task', () => {
    const totals = buildDailyTotals([
      done('first', 4), done('second', 4), done('again', 6, { taskId: 'first' }),
      done('future', 7), done('lastMonday', -3), done('lastThursday', 0)
    ]);
    const { week, previous, isCurrent } = buildWeeklyReview(totals, date(6));
    expect(isCurrent).toBe(true);
    expect(week.days.map(item => item.key)).toEqual(['2026-05-04', '2026-05-05', '2026-05-06']);
    expect(week.summary).toEqual({ tasks: 3, activeDays: 2, missed: 0, xp: 12 });
    expect(previous.days.map(item => item.key)).toEqual(['2026-04-27', '2026-04-28', '2026-04-29']);
    expect(previous.summary).toEqual({ tasks: 1, activeDays: 1, missed: 0, xp: 4 });
  });

  it('shows full past weeks, handles Sunday and Monday and keeps the start of the year in the same week', () => {
    const totals = buildDailyTotals([done('previousSunday', 3), done('monday', 4), done('sunday', 10)]);
    const full = buildWeeklyReview(totals, date(10));
    expect(full.week.days).toHaveLength(7);
    expect(full.week.summary.tasks).toBe(2);
    const past = buildWeeklyReview(totals, date(11), date(7));
    expect(past.week).toEqual(full.week);
    expect(past.previous).toEqual(full.previous);
    expect(past.isCurrent).toBe(false);
    expect(past.next).toBeNull();
    const monday = buildWeeklyReview(totals, date(11));
    expect(monday.week.days).toHaveLength(1);
    expect(monday.previous.summary.tasks).toBe(1);
    const year = buildWeeklyReview(totals, new Date(2026, 0, 1));
    expect(getLocalDateKey(year.week.start)).toBe('2025-12-29');
    expect(getLocalDateKey(year.week.end)).toBe('2026-01-01');
  });

  it('uses the final daily action, handles targeted reversals from a later week and preserves zero XP', () => {
    const totals = buildDailyTotals([
      done('early', 4),
      done('later', 4, { taskId: 'early', meta: { sequence: 1 }, note: 'TASK_MISSED', deltaXp: -4 }),
      done('revoked', 5),
      done('undo', 12, { taskId: 'revoked', note: 'TASK_UNDO', deltaXp: -4, meta: { reversesEventId: 'revoked' } }),
      done('free', 6, { deltaXp: 0 }),
      done('bonus', 7, { kind: 'adjustment', deltaXp: 8 }),
      done('purchase', 8, { kind: 'reward', deltaXp: -5 }),
      done('invalid', 8, { createdAt: 'invalid' })
    ]);
    const { week } = buildWeeklyReview(totals, date(13), date(4));
    expect(week.summary).toEqual({ tasks: 1, activeDays: 1, missed: 1, xp: 8 });
    expect(week.days[0]).toMatchObject({ tasks: 0, missed: 1, xp: 0 });
    expect(week.days[1].tasks).toBe(0);
    expect(week.days[2]).toMatchObject({ tasks: 1, xp: 0 });
  });

  it('assigns midnight to the new local day without counting records from Sunday twice', () => {
    const totals = buildDailyTotals([
      done('before', 3, { createdAt: new Date(2026, 4, 3, 23, 59, 59, 999).toISOString() }),
      done('after', 4, { createdAt: date(4, 0).toISOString() })
    ]);
    expect(buildWeeklyReview(totals, date(4)).week.summary.tasks).toBe(1);
    expect(buildWeeklyReview(totals, date(4), date(3)).week.summary.tasks).toBe(1);
  });

  it('moves back and forward by local dates, clamps future weeks, and handles an empty history', () => {
    const totals = new Map();
    const first = buildWeeklyReview(totals, date(6), date(21));
    expect(first.isCurrent).toBe(true);
    expect(first.week.summary).toEqual({ tasks: 0, activeDays: 0, missed: 0, xp: 0 });
    const last = buildWeeklyReview(totals, date(6), first.previous.start);
    const earlier = buildWeeklyReview(totals, date(6), last.previous.start);
    expect(earlier.next).toEqual(last.week.start);
    expect(buildWeeklyReview(totals, date(6), last.next)).toEqual(first);
  });
});
