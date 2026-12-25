import { describe, expect, it } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import { getLatestTaskEventsByDay, reconcileTaskEvents } from './taskEventHistory';

const event = (id: string, day: number, overrides: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id,
  kind: 'task',
  taskId: 'task',
  createdAt: new Date(2026, 8, day, 12).toISOString(),
  deltaXp: 4,
  note: 'TASK_DONE',
  ...overrides
});

describe('task event history reconciliation', () => {
  it('removes the targeted completion across dates and preserves another completion on the undo day', () => {
    const done = event('done', 6);
    const today = event('today', 7);
    const undo = event('undo', 7, {
      deltaXp: -4,
      note: 'TASK_UNDO',
      meta: { reversesEventId: done.id }
    });
    const events = [undo, today, done];
    expect(getLatestTaskEventsByDay(events)).toEqual([today]);
    expect(events).toEqual([undo, today, done]);
    expect(done.note).toBe('TASK_DONE');
  });

  it('preserves legacy undo events as period reset markers', () => {
    const done = event('done', 6);
    const undo = event('undo', 6, { note: 'undo', deltaXp: -4 });
    expect(reconcileTaskEvents([done, undo])).toEqual([done, undo]);
    expect(getLatestTaskEventsByDay([done, undo])).toEqual([undo]);
  });

  it('ignores missing and cross-task targeted undos instead of reversing unrelated work', () => {
    const done = event('done', 6);
    const crossTaskUndo = event('undo', 7, {
      taskId: 'other', note: 'TASK_UNDO', deltaXp: -4, meta: { reversesEventId: done.id }
    });
    const orphanUndo = event('orphan', 7, {
      note: 'TASK_UNDO', deltaXp: -4, meta: { reversesEventId: 'missing' }
    });
    expect(reconcileTaskEvents([done, crossTaskUndo, orphanUndo])).toEqual([done]);
  });

  it('uses persisted sequence for equal-time events independent of primary-key order', () => {
    const done = event('z-done', 6, { meta: { sequence: 1 } });
    const missed = event('a-missed', 6, {
      note: 'TASK_MISSED', deltaXp: -4, meta: { sequence: 2 }
    });
    expect(getLatestTaskEventsByDay([missed, done])).toEqual([missed]);
  });

  it('keeps a redo at the original time after its earlier completion was reversed', () => {
    const done = event('done', 6);
    const undo = event('undo', 7, {
      note: 'TASK_UNDO', deltaXp: -4, meta: { reversesEventId: done.id }
    });
    const redo = event('redo', 6);
    expect(getLatestTaskEventsByDay([redo, undo, done])).toEqual([redo]);
  });
});
