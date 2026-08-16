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
});
