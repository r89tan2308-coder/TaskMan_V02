import { describe, expect, it } from 'vitest';
import type { Task } from '../entities/task/types';
import type { LedgerEvent } from '../entities/ledger/types';
import { buildDayPlan, buildDayPlanText } from './dayPlan';

const now = new Date(2026, 11, 31, 23, 55); // Thursday. Tomorrow starts a new month and year.
const iso = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString();
const task = (id: string, fields: Partial<Task> = {}): Task => ({
  id, title: id, bucket: 'next', rarity: 'common', periodicity: 'one-time',
  createdAt: iso(1), updatedAt: iso(1), ...fields
});
const event = (taskId: string, note: string): LedgerEvent => ({
  id: taskId, kind: 'task', deltaXp: 0, taskId, note, createdAt: iso(31)
});

describe('day plan for chat', () => {
  it('includes all remaining day tasks across multiple Studio rows and queues', () => {
    const tasks = [
      ...Array.from({ length: 7 }, (_, index) => task(`Row ${index + 1}`, { bucket: 'today' })),
      task('Due', { bucket: 'inbox', deadline: iso(31) }),
      task('Past due', { bucket: 'backlog', deadline: iso(30) }),
      task('Tomorrow', { bucket: 'next', deadline: iso(32) }),
      task('Daily', { periodicity: 'daily', quota: { count: 1, per: 'week' } })
    ];
    const events = [{ ...event('Daily', 'TASK_DONE'), createdAt: iso(30) }];
    const plan = buildDayPlan(tasks, events, 'today', 'en', now);
    expect(plan.count).toBe(10);
    expect(plan.text.split('\n').slice(1)).toEqual([
      ...Array.from({ length: 7 }, (_, index) => `${index + 1}. Row ${index + 1}`),
      expect.stringMatching(/^8\. Due .*\(overdue\)$/),
      expect.stringMatching(/^9\. Past due .*\(overdue\)$/),
      '10. Daily'
    ]);
  });

  it('copies open undated tasks across every queue, including repeats on other weekdays', () => {
    const tasks = [
      task('Inbox', { bucket: 'inbox' }),
      task('Today', { bucket: 'today' }),
      task('Next'),
      task('Backlog', { bucket: 'backlog', comment: 'private' }),
      task('Mondays', { periodicity: 'daily', allowedWeekdays: [1] }),
      task('Weekly', { periodicity: 'weekly' }),
      task('Yesterday', { deadline: iso(30) }),
      task('Dated today', { deadline: iso(31), bucket: 'today' }),
      task('Dated series', { deadline: iso(32), periodicity: 'daily' }),
      task('Archived', { archived: true }),
      task('Completed'),
      task('Skipped')
    ];
    const events = [event('Completed', 'TASK_DONE'), event('Skipped', 'TASK_MISSED')];
    expect(buildDayPlan(tasks, events, 'undated', 'en', now)).toEqual({
      count: 6,
      text: [
        'Undated tasks for a motivational video', '1. Inbox', '2. Today', '3. Next', '4. Backlog',
        '5. Mondays', '6. Weekly'
      ].join('\n')
    });
  });

  it('copies just the remaining Today queue, scheduled tasks and outstanding deadlines', () => {
    const tasks = [
      task('Без срока', { bucket: 'today', comment: 'private note' }),
      task('Со сроком', { deadline: iso(30) }),
      task('Отложено'),
      task('Готово', { bucket: 'today' }),
      task('Пропущено', { bucket: 'today' }),
      task('Архив', { bucket: 'today', archived: true }),
      task('Завтра', { deadline: iso(32) }),
      task('Привычка', { periodicity: 'daily', allowedWeekdays: [4] })
    ];
    const text = buildDayPlanText(tasks, [event('Готово', 'TASK_DONE'), event('Пропущено', 'TASK_MISSED')], 'today', 'ru', now);
    expect(text.split('\n')).toEqual([
      expect.stringContaining('31 декабря 2026'), '1. Без срока',
      expect.stringMatching(/^2\. Со сроком — срок 30 декабря 2026.*09:00 \(просрочено\)$/), '3. Привычка'
    ]);
  });

  it('uses the entire next local date and the next occurrence of recurring tasks', () => {
    const tasks = [
      task('Past', { deadline: iso(31) }),
      task('Today queue', { bucket: 'today' }),
      task('Midnight', { deadline: iso(32, 0), bucket: 'backlog' }),
      task('Daily', { periodicity: 'daily', allowedWeekdays: [5] }),
      task('Thursdays', { periodicity: 'daily', allowedWeekdays: [4] }),
      task('Weekly', { periodicity: 'weekly', createdAt: iso(25) }),
      task('Completed this week', { periodicity: 'weekly', deadline: iso(25) }),
      task('Later', { deadline: iso(33) }),
      task('Future series', { periodicity: 'daily', deadline: iso(33) })
    ];
    const events = [event('Daily', 'TASK_DONE'), event('Completed this week', 'TASK_DONE')];
    expect(buildDayPlanText(tasks, events, 'tomorrow', 'en', now).split('\n')).toEqual([
      'Plan for January 1, 2027', expect.stringMatching(/^1\. Midnight — due .*12:00/), '2. Daily', '3. Weekly'
    ]);
    expect(now.getDate()).toBe(31);
  });

  it('evaluates quotas for the selected week or month', () => {
    const tasks = [
      task('weekly quota', { periodicity: 'daily', quota: { count: 1, per: 'week' } }),
      task('monthly quota', { periodicity: 'daily', quota: { count: 1, per: 'month' } })
    ];
    const events = tasks.map(t => event(t.id, 'TASK_DONE'));
    expect(buildDayPlanText(tasks, events, 'tomorrow', 'en', now).split('\n').slice(1)).toEqual(['1. monthly quota']);
  });

  it('dates an empty plan explicitly', () => {
    expect(buildDayPlanText([], [], 'tomorrow', 'en', now)).toBe('Plan for January 1, 2027\nNo tasks.');
  });
});
