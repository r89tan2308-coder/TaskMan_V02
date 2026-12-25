import { describe, expect, it } from 'vitest';
import type { Task } from '../entities/task/types';
import { buildTaskReorder, getTaskMoveTargets, getTaskSortValue } from './taskReorder';

const makeTask = (id: string, sortOrder?: number): Task => ({
  id, title: id, sortOrder, bucket: 'inbox', periodicity: 'one-time', rarity: 'common',
  createdAt: '2026-11-18T12:00:00Z', updatedAt: '2026-11-18T12:00:00Z'
});

describe('manual task ordering', () => {
  const tasks = [makeTask('a', 70), makeTask('b', 60), makeTask('c', 40)];

  it('finds neighbours only within the supplied queue', () => {
    expect(getTaskMoveTargets([]).size).toBe(0);
    expect(getTaskMoveTargets([tasks[1]]).size).toBe(0);
    const targets = getTaskMoveTargets(tasks);
    expect(targets.get('a')).toEqual({ up: undefined, down: 'b' });
    expect(targets.get('b')).toEqual({ up: 'a', down: 'c' });
    expect(targets.get('c')).toEqual({ up: 'b', down: undefined });
    expect(targets.has('other')).toBe(false);
  });

  it('swaps only adjacent ranks, preserving the queue and original tasks for undo', () => {
    const changes = buildTaskReorder(tasks, 'c', 'b');
    expect(changes).toEqual([
      { expected: tasks[2], changes: { sortOrder: 60 } },
      { expected: tasks[1], changes: { sortOrder: 40 } }
    ]);
    expect(tasks.map(getTaskSortValue)).toEqual([70, 60, 40]);
    expect(buildTaskReorder(tasks, 'b', 'c')).toEqual(changes);
  });

  it('preserves drag-and-drop across multiple rows, changing a bucket only when requested', () => {
    expect(buildTaskReorder(tasks, 'a', 'c', 'today')).toEqual([
      { expected: tasks[1], changes: { sortOrder: 70 } },
      { expected: tasks[2], changes: { sortOrder: 60 } },
      { expected: tasks[0], changes: { sortOrder: 40, bucket: 'today' } }
    ]);
  });

  it('splits equal ranks when imported tasks share creation times', () => {
    const tied = [makeTask('a'), makeTask('b'), makeTask('c')];
    const updates = buildTaskReorder(tied, 'b', 'a');
    expect(updates.map(update => update.expected.id)).toEqual(['b', 'a', 'c']);
    const ranks = updates.map(update => update.changes.sortOrder);
    expect(ranks[0]).toBeGreaterThan(ranks[1]);
    expect(ranks[1]).toBeGreaterThan(ranks[2]);
  });

  it('ignores unknown endpoints and drops on the original task', () => {
    expect(buildTaskReorder(tasks, 'missing', 'a')).toEqual([]);
    expect(buildTaskReorder(tasks, 'a', 'missing')).toEqual([]);
    expect(buildTaskReorder(tasks, 'a', 'a')).toEqual([]);
  });
});
