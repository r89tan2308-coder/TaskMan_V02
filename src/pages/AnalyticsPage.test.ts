import { describe, expect, it } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import { buildDailySeriesRange } from './AnalyticsPage';

const makeEvent = (overrides: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id: 'event-1',
  kind: 'task',
  taskId: 'task-1',
  deltaXp: 4,
  createdAt: new Date(2026, 5, 26, 12, 0, 0, 0).toISOString(),
  note: 'TASK_DONE',
  meta: { eventType: 'TASK_DONE' },
  ...overrides
});

describe('buildDailySeriesRange', () => {
  const targetDay = new Date(2026, 5, 26);

  it('uses the stored ledger delta for historical XP', () => {
    const series = buildDailySeriesRange(
      targetDay,
      targetDay,
      [makeEvent({ deltaXp: 4 })],
      'xp'
    );

    expect(series).toHaveLength(1);
    expect(series[0].value).toBe(4);
  });

  it('keeps historical XP visible even if the task no longer exists', () => {
    const series = buildDailySeriesRange(
      targetDay,
      targetDay,
      [makeEvent({ deltaXp: 6 })],
      'xp'
    );

    expect(series[0].value).toBe(6);
  });

  it('removes a completion even when its targeted undo is outside the chart date range', () => {
    const done = makeEvent();
    const undo = makeEvent({
      id: 'undo', createdAt: new Date(2026, 5, 27, 12).toISOString(), deltaXp: -4,
      note: 'TASK_UNDO', meta: { eventType: 'TASK_UNDO', reversesEventId: done.id }
    });
    for (const metric of ['xp', 'tasks'] as const) {
      expect(buildDailySeriesRange(targetDay, targetDay, [done, undo], metric)[0].value).toBe(0);
    }
  });

  it('preserves a later completion and adjustment on the day an earlier completion is undone', () => {
    const done = makeEvent();
    const later = makeEvent({ id: 'later', createdAt: new Date(2026, 5, 27, 9).toISOString(), deltaXp: 6 });
    const undo = makeEvent({
      id: 'undo', createdAt: new Date(2026, 5, 27, 12).toISOString(), deltaXp: -4,
      note: 'TASK_UNDO', meta: { reversesEventId: done.id }
    });
    const adjustment = makeEvent({ id: 'adjustment', kind: 'adjustment', createdAt: later.createdAt, deltaXp: 3 });
    const events = [done, later, undo, adjustment];
    const end = new Date(2026, 5, 27);
    expect(buildDailySeriesRange(targetDay, end, events, 'xp').map((point) => point.value)).toEqual([0, 9]);
    expect(buildDailySeriesRange(targetDay, end, events, 'tasks').map((point) => point.value)).toEqual([0, 1]);
  });

  it('counts explicit zero-XP completions and preserves legacy undo resets', () => {
    const done = makeEvent({ deltaXp: 0 });
    expect(buildDailySeriesRange(targetDay, targetDay, [done], 'tasks')[0].value).toBe(1);
    const undo = makeEvent({
      id: 'undo', createdAt: new Date(2026, 5, 26, 13).toISOString(), deltaXp: 0,
      note: 'undo', meta: undefined
    });
    expect(buildDailySeriesRange(targetDay, targetDay, [done, undo], 'tasks')[0].value).toBe(0);
  });
});
