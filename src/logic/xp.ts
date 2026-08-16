import { Task } from '../entities/task/types';

export const MIN_TASK_XP = 1;
export const MAX_TASK_XP = 10;
export const DEFAULT_TASK_XP = 5;

export const isCanonicalTaskXp = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= MIN_TASK_XP &&
  value <= MAX_TASK_XP;

export const normalizeTaskXp = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TASK_XP;
  }
  return Math.min(MAX_TASK_XP, Math.max(MIN_TASK_XP, Math.round(value)));
};

export const resolveTaskXpOverrideForSave = (
  existingValue: number | undefined,
  draftValue: unknown,
  valueChanged: boolean
) => (valueChanged ? normalizeTaskXp(draftValue) : existingValue);

export function xpForTask(task: Task): number {
  return normalizeTaskXp(task.xpOverride);
}
