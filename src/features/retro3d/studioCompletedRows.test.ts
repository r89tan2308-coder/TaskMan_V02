import { describe, expect, it } from 'vitest';
import type { Retro3DTaskBinding } from './types';
import { studioCompletedRows } from './studioCompletedRows';

const row = (id: string, completionEventId?: string): Retro3DTaskBinding => ({
  id, completionEventId, title: id, xp: 5, completed: true, canUndo: Boolean(completionEventId)
});

describe('Studio completed Today + earlier history', () => {
  it('retains a freshly completed task when earlier history is an explicit empty array', () => {
    const completed = row('fresh', 'actual-task-event');
    const rows = studioCompletedRows({ completedTasks: [completed], completedHistoryTasks: [] });
    expect(rows).toEqual([completed]);
    expect(rows[0].canUndo).toBe(true);
  });

  it('supports bindings that do not expose earlier history', () => {
    const completed = row('fresh', 'today');
    expect(studioCompletedRows({ completedTasks: [completed] })).toEqual([completed]);
  });

  it('preserves native chronology across both lists, without deduplicating recurring task IDs', () => {
    const rows = [row('repeat', 'today-new'), row('second', 'today-older'), row('repeat', 'yesterday'), row('repeat', 'last-week')];
    expect(studioCompletedRows({ completedTasks: rows.slice(0, 2), completedHistoryTasks: rows.slice(2) })).toEqual(rows);
  });

  it('deduplicates only exact persisted event IDs and keeps Today metadata first', () => {
    const current = row('same', 'event');
    const duplicate = { ...current, title: 'Stale copy' };
    expect(studioCompletedRows({ completedTasks: [current], completedHistoryTasks: [duplicate] })).toEqual([current]);
  });

  it('does not infer a shared event from absent IDs', () => {
    const rows = [row('first'), row('second')];
    expect(studioCompletedRows({ completedTasks: [rows[0]], completedHistoryTasks: [rows[1]] })).toEqual(rows);
  });

  it('keeps historical rows available when Today is empty', () => {
    const historical = row('past', 'past-event');
    expect(studioCompletedRows({ completedTasks: [], completedHistoryTasks: [historical] })).toEqual([historical]);
  });

  it('does not mutate source arrays or task objects', () => {
    const current = Object.freeze(row('fresh', 'today'));
    const today = Object.freeze([current]);
    const history = Object.freeze([row('past', 'past')]);
    expect(studioCompletedRows({ completedTasks: today, completedHistoryTasks: history })).toEqual([...today, ...history]);
    expect(today).toEqual([current]);
  });
});
