import { describe, expect, it } from 'vitest';
import { enumerateDisplayGroups } from './taskDisplayOrder';

describe('task display order', () => {
  it('numbers items continuously in the supplied group order', () => {
    const overdue = { id: 'overdue' };
    const dueSoon = { id: 'due-soon' };
    const today = { id: 'today' };

    expect(enumerateDisplayGroups([[overdue], [dueSoon, today]])).toEqual([
      [{ item: overdue, position: 1 }],
      [
        { item: dueSoon, position: 2 },
        { item: today, position: 3 }
      ]
    ]);
  });

  it('compacts positions after filtering without leaving gaps', () => {
    const tasks = [{ id: 'first' }, { id: 'second' }, { id: 'third' }];
    const visibleTasks = tasks.filter((task) => task.id !== 'second');

    expect(enumerateDisplayGroups([visibleTasks])).toEqual([
      [
        { item: tasks[0], position: 1 },
        { item: tasks[2], position: 2 }
      ]
    ]);
  });

  it('reassigns positions after reordering without mutating the items', () => {
    const first = Object.freeze({ id: 'first' });
    const second = Object.freeze({ id: 'second' });

    const [positionedTasks] = enumerateDisplayGroups([[second, first]]);

    expect(positionedTasks).toEqual([
      { item: second, position: 1 },
      { item: first, position: 2 }
    ]);
    expect(first).toEqual({ id: 'first' });
    expect(second).toEqual({ id: 'second' });
  });
});
