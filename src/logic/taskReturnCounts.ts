import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import {
  buildTaskStatusById,
  getCurrentPeriodDeadline,
  isTaskAllowedInTodayFlow
} from './taskStatus';

export interface TaskReturnCounts {
  badgeCount: number;
  overdueIncompleteCount: number;
  todayIncompleteCount: number;
}

const isSameLocalDate = (left: Date, right: Date) =>
  left.getFullYear() === right.getFullYear() &&
  left.getMonth() === right.getMonth() &&
  left.getDate() === right.getDate();

const shouldSurfaceTaskInToday = (task: Task, now = new Date()) => {
  if (!isTaskAllowedInTodayFlow(task, now)) return false;
  if (task.periodicity === 'daily') return true;
  const currentDeadline = getCurrentPeriodDeadline(task, now);
  return Boolean(currentDeadline && isSameLocalDate(currentDeadline, now));
};

export const getTaskReturnCounts = (
  tasks: Task[],
  events: LedgerEvent[],
  referenceDate = new Date()
): TaskReturnCounts => {
  const statusById = buildTaskStatusById(tasks, events, referenceDate);
  const overdueTaskIds = new Set<string>();
  const todayTaskIds = new Set<string>();

  for (const task of tasks) {
    const status = statusById[task.id] ?? 'pending';
    if (status !== 'pending' && status !== 'overdue') continue;
    if (!isTaskAllowedInTodayFlow(task, referenceDate)) continue;

    if (status === 'overdue') {
      overdueTaskIds.add(task.id);
      continue;
    }

    if (task.bucket === 'today' || shouldSurfaceTaskInToday(task, referenceDate)) {
      todayTaskIds.add(task.id);
    }
  }

  const uniqueBadgeTaskIds = new Set([...overdueTaskIds, ...todayTaskIds]);
  return {
    badgeCount: uniqueBadgeTaskIds.size,
    overdueIncompleteCount: overdueTaskIds.size,
    todayIncompleteCount: todayTaskIds.size
  };
};
