import { describe, expect, it } from 'vitest';
import type { Task } from '../entities/task/types';
import type { LedgerEvent } from '../entities/ledger/types';
import { buildTaskStatusById, getCompletedTodayTaskIds } from './taskStatus';
import { buildTodayHistory } from './todayHistory';

const date = (day: number, hour = 12) => new Date(2026, 4, day, hour);
const today = date(6);
const task = (id: string, periodicity: Task['periodicity']): Task => ({
  id, title: id, periodicity, rarity: 'common', bucket: 'today',
  createdAt: date(1).toISOString(), updatedAt: date(1).toISOString()
});
const done = (taskId: string, day: number, extra: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id: taskId + day, taskId, kind: 'task', note: 'TASK_DONE', deltaXp: 4,
  createdAt: date(day).toISOString(), ...extra
});

describe('today history shared by progress, XP and task status', () => {
  it.each(['one-time', 'daily', 'weekly', 'monthly', 'yearly'] as const)(
    'preserves the full-ledger result for %s tasks across midnight and a targeted undo', periodicity => {
      const tasks = [task('a', periodicity), task('b', periodicity)];
      const events = [
        done('a', 4), done('a', 5), done('b', 6, { deltaXp: 0 }),
        done('a', 6, { note: 'TASK_UNDO', meta: { reversesEventId: 'a5' }, deltaXp: -4 }),
        done('deleted', 6), done('b', 7)
      ];
      for (const day of [date(5), today, date(7)]) {
        const snapshot = buildTodayHistory(tasks, events, day);
        expect(buildTaskStatusById(tasks, snapshot.currentEvents, day))
          .toEqual(buildTaskStatusById(tasks, events, day));
        expect(new Set(snapshot.today.map(row => row.task.id))).toEqual(getCompletedTodayTaskIds(tasks, events, day));
        expect(snapshot.history.some(row => row.eventId === 'a5')).toBe(false);
      }
      expect(buildTodayHistory(tasks, events, today).dailyXp).toBe(0);
    }
  );

  it('retains the latest event per period, penalties and zero XP without counting adjustments', () => {
    const tasks = [task('a', 'weekly'), task('b', 'daily'), task('c', 'daily')];
    const events = [
      done('a', 4), done('a', 5), done('b', 6),
      done('b', 6, { id: 'skipped', note: 'TASK_MISSED', deltaXp: -2, meta: { sequence: 1 } }),
      done('c', 6, { deltaXp: 0 }), done('c', 6, { id: 'bonus', kind: 'adjustment', deltaXp: 15 })
    ];
    const snapshot = buildTodayHistory(tasks, events, today);
    expect(snapshot.today.map(row => row.eventId)).toEqual(['c6']);
    expect(snapshot.history.map(row => row.eventId)).toEqual(['a5']);
    expect(snapshot.dailyXp).toBe(-2);
  });

  it('rechecks the deadline without rebuilding the history within one day', () => {
    const tasks = [{ ...task('due', 'daily'), deadline: date(6, 10).toISOString() }];
    const { currentEvents } = buildTodayHistory(tasks, [done('due', 5)], date(6, 0));
    expect(buildTaskStatusById(tasks, currentEvents, date(6, 9)).due).toBe('pending');
    expect(buildTaskStatusById(tasks, currentEvents, date(6, 11)).due).toBe('overdue');
  });
});
