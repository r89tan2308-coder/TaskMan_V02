import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import { computeStreak, computeTaskDailyStreak } from './streak';

const localIso = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0).toISOString();

let eventCounter = 0;

const buildEvent = (
  overrides: Partial<LedgerEvent> & Pick<LedgerEvent, 'taskId' | 'createdAt'>
): LedgerEvent => ({
  id: overrides.id ?? `event-${++eventCounter}`,
  kind: 'task',
  deltaXp: 10,
  note: 'TASK_DONE',
  meta: {
    eventType: 'TASK_DONE'
  },
  ...overrides
});

describe('streak logic', () => {
  it('counts consecutive successful periods, not raw task events', () => {
    const events = [
      buildEvent({ taskId: 'a', createdAt: localIso(2026, 4, 15, 9, 0) }),
      buildEvent({ taskId: 'b', createdAt: localIso(2026, 4, 16, 9, 0) }),
      buildEvent({ taskId: 'c', createdAt: localIso(2026, 4, 16, 10, 0) }),
      buildEvent({ taskId: 'd', createdAt: localIso(2026, 4, 17, 9, 0) })
    ];

    expect(
      computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, new Date(2026, 3, 17, 12, 0))
    ).toMatchObject({
      currentCount: 3,
      bestCount: 3
    });
  });

  it('does not count missed and undone task events as streak completions', () => {
    const events = [
      buildEvent({ taskId: 'done', createdAt: localIso(2026, 4, 15, 9, 0) }),
      buildEvent({
        taskId: 'missed',
        createdAt: localIso(2026, 4, 16, 9, 0),
        deltaXp: -10,
        note: 'TASK_MISSED',
        meta: { eventType: 'TASK_MISSED' }
      }),
      buildEvent({ taskId: 'undone', createdAt: localIso(2026, 4, 16, 10, 0) }),
      buildEvent({
        taskId: 'undone',
        createdAt: localIso(2026, 4, 16, 11, 0),
        deltaXp: -10,
        note: 'TASK_UNDO',
        meta: { eventType: 'TASK_UNDO' }
      }),
      buildEvent({ taskId: 'today', createdAt: localIso(2026, 4, 17, 9, 0) })
    ];

    expect(
      computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, new Date(2026, 3, 17, 12, 0))
    ).toMatchObject({
      currentCount: 1,
      bestCount: 1
    });
  });

  it('expires current app streaks when the latest completed period is stale', () => {
    const events = [
      buildEvent({ taskId: 'a', createdAt: localIso(2026, 4, 15, 9, 0) }),
      buildEvent({ taskId: 'b', createdAt: localIso(2026, 4, 16, 9, 0) })
    ];

    expect(
      computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, new Date(2026, 3, 17, 12, 0))
    ).toMatchObject({
      currentCount: 2,
      bestCount: 2
    });

    expect(
      computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, new Date(2026, 3, 18, 12, 0))
    ).toMatchObject({
      currentCount: 0,
      bestCount: 2
    });
  });

  it('keeps a task daily streak through the next unfinished day only', () => {
    const events = [
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 15, 9, 0) }),
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 16, 9, 0) }),
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 17, 9, 0) })
    ];

    expect(computeTaskDailyStreak(events, 'daily', new Date(2026, 3, 18, 12, 0))).toMatchObject({
      currentCount: 3,
      bestCount: 3
    });

    expect(computeTaskDailyStreak(events, 'daily', new Date(2026, 3, 19, 12, 0))).toMatchObject({
      currentCount: 0,
      bestCount: 3
    });
  });

  it('breaks a task daily streak when the latest event for a day is missed or undo', () => {
    const events = [
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 15, 9, 0) }),
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 16, 9, 0) }),
      buildEvent({ taskId: 'daily', createdAt: localIso(2026, 4, 17, 9, 0) }),
      buildEvent({
        taskId: 'daily',
        createdAt: localIso(2026, 4, 17, 11, 0),
        deltaXp: -10,
        note: 'TASK_UNDO',
        meta: { eventType: 'TASK_UNDO' }
      })
    ];

    expect(computeTaskDailyStreak(events, 'daily', new Date(2026, 3, 18, 12, 0))).toMatchObject({
      currentCount: 0,
      bestCount: 2
    });
  });

  it('removes a targeted historical completion from current and best streaks', () => {
    const first = buildEvent({ id: 'first', taskId: 'daily', createdAt: localIso(2026, 4, 15, 9) });
    const second = buildEvent({ id: 'second', taskId: 'daily', createdAt: localIso(2026, 4, 16, 9) });
    const third = buildEvent({ id: 'third', taskId: 'daily', createdAt: localIso(2026, 4, 17, 9) });
    const undo = buildEvent({
      taskId: 'daily', createdAt: localIso(2026, 4, 18, 12), deltaXp: -10,
      note: 'TASK_UNDO', meta: { reversesEventId: second.id }
    });
    const events = [first, second, third, undo];
    const reference = new Date(2026, 3, 18, 13);
    expect(computeTaskDailyStreak(events, 'daily', reference)).toMatchObject({ currentCount: 1, bestCount: 1 });
    expect(computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, reference))
      .toMatchObject({ currentCount: 1, bestCount: 1 });
  });
});

describe('streak calendar periods across daylight-saving changes', () => {
  beforeEach(() => vi.stubEnv('TZ', 'America/Denver'));
  afterEach(() => vi.unstubAllEnvs());

  it.each([[2026, 3, 7], [2026, 10, 31]])(
    'keeps consecutive local days around %i-%i-%i', (year, month, day) => {
      const dates = [0, 1, 2].map((offset) => new Date(year, month - 1, day + offset, 12));
      expect(dates[0].getTimezoneOffset()).not.toBe(dates[2].getTimezoneOffset());
      const events = dates.map((date) => buildEvent({ taskId: 'daily', createdAt: date.toISOString() }));
      const reference = new Date(year, month - 1, day + 3, 12);
      expect(computeTaskDailyStreak(events, 'daily', reference)).toMatchObject({ currentCount: 3, bestCount: 3 });
      expect(computeStreak(events, { kind: 'daily' }, { requiredCountPerPeriod: 1 }, reference))
        .toMatchObject({ currentCount: 3, bestCount: 3 });
    }
  );

  it('keeps consecutive ISO weeks through the spring clock change', () => {
    const events = [2, 9, 16].map((day) => buildEvent({ taskId: 'weekly', createdAt: localIso(2026, 3, day, 12) }));
    expect(computeStreak(events, { kind: 'weekly' }, { requiredCountPerPeriod: 1 }, new Date(2026, 2, 16, 13)))
      .toMatchObject({ currentCount: 3, bestCount: 3 });
  });

  it('keeps custom calendar-day periods consecutive through the spring clock change', () => {
    const events = [6, 8, 10].map((day) => buildEvent({ taskId: 'custom', createdAt: localIso(2026, 3, day, 12) }));
    expect(computeStreak(events, { kind: 'custom', lengthDays: 2 }, { requiredCountPerPeriod: 1 }, new Date(2026, 2, 10, 13)))
      .toMatchObject({ currentCount: 3, bestCount: 3 });
  });
});
