import type { Task } from './task/types';

export const TEMPLATES_KEY = 'taskmanTemplates';

export type TemplateTask = Pick<Task,
  'title' | 'comment' | 'completionReward' | 'bucket' | 'rarity' | 'periodicity' |
  'skillTags' | 'quota' | 'allowedWeekdays'
> & {
  xpOverride: number;
  progressEnabled: boolean;
  checklist: string[];
};

export type TemplateContent =
  | { kind: 'task'; task: TemplateTask }
  | { kind: 'project'; title: string; description?: string; tasks: TemplateTask[] };

export type SavedTemplate = TemplateContent & { id: string; name: string };

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown) => typeof value === 'string' && Boolean(value.trim());
const textList = (value: unknown) => Array.isArray(value) && value.every(nonEmpty);
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max;

function validTask(value: unknown) {
  if (!record(value)) return false;
  const { quota, allowedWeekdays } = value;
  return nonEmpty(value.title) &&
    ['today', 'inbox', 'next', 'backlog'].includes(value.bucket as string) &&
    ['common', 'rare', 'epic', 'legendary'].includes(value.rarity as string) &&
    ['daily', 'weekly', 'monthly', 'yearly', 'one-time'].includes(value.periodicity as string) &&
    integer(value.xpOverride, 10) && typeof value.progressEnabled === 'boolean' &&
    (value.comment === undefined || typeof value.comment === 'string') &&
    (value.completionReward === undefined || typeof value.completionReward === 'string') &&
    textList(value.checklist) && (value.skillTags === undefined || textList(value.skillTags)) &&
    (quota === undefined || (record(quota) && integer(quota.count) && (quota.per === 'month' || quota.per === 'week'))) &&
    (allowedWeekdays === undefined || (Array.isArray(allowedWeekdays) && allowedWeekdays.every(day => integer(day, 7))));
}

export function validTemplates(value: unknown): value is SavedTemplate[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every(entry => {
    if (!record(entry) || typeof entry.id !== 'string' || !entry.id.trim() || ids.has(entry.id) ||
      !nonEmpty(entry.name)) return false;
    ids.add(entry.id);
    if (entry.kind === 'task') return validTask(entry.task);
    return entry.kind === 'project' && nonEmpty(entry.title) &&
      (entry.description === undefined || typeof entry.description === 'string') &&
      Array.isArray(entry.tasks) && entry.tasks.every(validTask);
  });
}
