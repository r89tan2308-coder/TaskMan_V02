import type { Task, TaskBucket } from '../entities/task/types';

export const getTaskSortValue = (task: Task) =>
  typeof task.sortOrder === 'number' ? task.sortOrder : Date.parse(task.createdAt) || 0;

export interface TaskMoveTargets {
  up?: string;
  down?: string;
}

/** Neighbours are taken from one visible, manually ordered list. */
export function getTaskMoveTargets(tasks: readonly Pick<Task, 'id'>[]) {
  const targets = new Map<string, TaskMoveTargets>();
  if (tasks.length < 2) return targets;
  tasks.forEach((task, index) => {
    targets.set(task.id, { up: tasks[index - 1]?.id, down: tasks[index + 1]?.id });
  });
  return targets;
}

export function buildTaskReorder(
  tasks: readonly Task[],
  sourceId: string,
  targetId: string,
  nextSourceBucket?: TaskBucket
) {
  const source = tasks.findIndex(task => task.id === sourceId);
  const target = tasks.findIndex(task => task.id === targetId);
  if (source < 0 || target < 0 || source === target) return [];

  const reordered = [...tasks];
  const [moved] = reordered.splice(source, 1);
  reordered.splice(target, 0, moved);

  // Reuse the same ranks so moving a task in a project leaves other projects in place.
  // Old imports and simultaneous creations can have tied timestamps; split ties once.
  const ranks = tasks.map(getTaskSortValue);
  const hasTies = ranks.some((value, index) => index > 0 && value === ranks[index - 1]);
  const base = Math.max(Date.now(), ranks[0]) + ranks.length;
  const updates: { expected: Task; changes: { sortOrder: number; bucket?: TaskBucket } }[] = [];
  for (const [index, expected] of reordered.entries()) {
    if (!hasTies && tasks[index] === expected) continue;
    const changes = {
      sortOrder: hasTies ? base - index : ranks[index],
      ...(expected.id === sourceId && nextSourceBucket ? { bucket: nextSourceBucket } : {})
    };
    updates.push({ expected, changes });
  }
  return updates;
}
