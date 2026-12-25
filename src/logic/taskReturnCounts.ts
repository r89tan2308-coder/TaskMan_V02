import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import {
  buildTaskStatusById,
  getCurrentPeriodDeadline,
  isSameLocalDate,
  isTaskAllowedInTodayFlow
} from './taskStatus';

export interface TaskReturnCounts {
  badgeCount: number;
  overdueIncompleteCount: number;
  todayIncompleteCount: number;
}

export type TaskReturnScope = { today: boolean; overdue: boolean };

// Eligibility is independent of history. Re-evaluate it when the clock crosses a deadline.
export const taskReturnGroup = (task: Task, now: Date) => {
  if (task.archived || !isTaskAllowedInTodayFlow(task, now)) return;
  const deadline = getCurrentPeriodDeadline(task, now);
  if (deadline && deadline < now) return 'overdue';
  if (task.bucket === 'today' || task.periodicity === 'daily' || (deadline && isSameLocalDate(deadline, now))) {
    return 'today';
  }
};

export const getTaskReturnCounts = (
  tasks: Task[],
  events: LedgerEvent[],
  referenceDate = new Date()
): TaskReturnCounts => {
  const statusById = buildTaskStatusById(tasks, events, referenceDate);
  return countOpenTaskReturns(tasks, referenceDate, id =>
    statusById[id] === 'pending' || statusById[id] === 'overdue'
  );
};

export const countOpenTaskReturns = (
  tasks: Task[],
  referenceDate: Date,
  isOpen: (id: string) => boolean
): TaskReturnCounts => {
  const overdueTaskIds = new Set<string>();
  const todayTaskIds = new Set<string>();

  for (const task of tasks) {
    if (!isOpen(task.id)) continue;
    const group = taskReturnGroup(task, referenceDate);
    if (group === 'overdue') overdueTaskIds.add(task.id);
    if (group === 'today') todayTaskIds.add(task.id);
  }

  const uniqueBadgeTaskIds = new Set([...overdueTaskIds, ...todayTaskIds]);
  return {
    badgeCount: uniqueBadgeTaskIds.size,
    overdueIncompleteCount: overdueTaskIds.size,
    todayIncompleteCount: todayTaskIds.size
  };
};
