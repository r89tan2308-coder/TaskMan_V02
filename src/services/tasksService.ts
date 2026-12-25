import { db } from '../db';
import {
  createTask as repoCreateTask,
  deleteTask as repoDeleteTask,
  getCreationUndo,
  listTasks as repoListTasks,
  undoTaskAction as repoUndoTaskAction,
  updateTasks as repoUpdateTasks,
  type TaskChanges,
  type TaskUndo,
  type TaskUpdate
} from '../db/repositories/tasksRepo';
import {
  Task,
  Rarity,
  Periodicity,
  TaskReminder,
  TaskChecklistItem,
  TaskBucket,
  AllowedWeekday
} from '../entities/task/types';
import { normalizeTaskSchedule, suggestTaskBucket } from '../entities/task/buckets';
import { normalizeAllowedWeekdays } from '../entities/task/weekdays';
import { scheduleAppBadgeRefresh } from './appBadgeService';
import { normalizeTaskXp } from '../logic/xp';
import { LoggedTaskEventResult, logTaskEventByTaskId } from './taskEventService';

export { TaskConflictError, MissingProjectError, type TaskChanges, type TaskUndo } from '../db/repositories/tasksRepo';

const parseTimestamp = (value?: string) => {
  if (!value) return NaN;
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) return parsed;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : NaN;
};

const normalizeText = (value?: string) => (value ?? '').trim().toLowerCase();

const normalizeTags = (tags?: string[]) =>
  Array.isArray(tags)
    ? tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean).sort().join('|')
    : '';

const normalizeWeekdays = (weekdays?: readonly AllowedWeekday[]) =>
  (normalizeAllowedWeekdays(weekdays) ?? []).join('|');

const normalizeChecklist = (items?: TaskChecklistItem[]) =>
  JSON.stringify([...(items ?? [])].sort((a, b) => a.order - b.order)
    .map(item => [normalizeText(item.text), item.done]));

const isDuplicateTask = (task: Task, input: CreateTaskInput, nowMs: number) => {
  const createdAtMs = parseTimestamp(task.createdAt);
  if (Number.isNaN(createdAtMs)) return false;
  if (Math.abs(nowMs - createdAtMs) > 2000) return false;
  return (
    normalizeText(task.title) === normalizeText(input.title) &&
    task.periodicity === input.periodicity &&
    task.rarity === input.rarity &&
    task.bucket === input.bucket &&
    (task.projectId ?? null) === (input.projectId ?? null) &&
    (task.xpOverride ?? null) === (input.xpOverride ?? null) &&
    (task.deadline ?? null) === (input.deadline ?? null) &&
    task.reminder?.offsetMinutes === input.reminder?.offsetMinutes &&
    task.quota?.count === input.quota?.count &&
    task.quota?.per === input.quota?.per &&
    normalizeChecklist(task.checklist) === normalizeChecklist(input.checklist) &&
    normalizeText(task.comment) === normalizeText(input.comment) &&
    normalizeText(task.completionReward) === normalizeText(input.completionReward) &&
    Boolean(task.progressEnabled) === Boolean(input.progressEnabled) &&
    (task.progressValue ?? null) === (input.progressValue ?? null) &&
    normalizeTags(task.skillTags) === normalizeTags(input.skillTags) &&
    normalizeWeekdays(task.allowedWeekdays) === normalizeWeekdays(input.allowedWeekdays)
  );
};

export interface CreateTaskInput {
  title: string;
  rarity: Rarity;
  periodicity: Periodicity;
  quota?: {
    count: number;
    per: 'week' | 'month';
  };
  deadline?: string;
  reminder?: TaskReminder;
  xpOverride?: number;
  comment?: string;
  completionReward?: string;
  projectId?: string | null;
  checklist?: TaskChecklistItem[];
  skillTags?: string[];
  progressEnabled?: boolean;
  progressValue?: number;
  bucket?: TaskBucket;
  allowedWeekdays?: AllowedWeekday[];
}

export interface CreateTaskResult {
  id: string;
  created: boolean;
}

interface CreationOptions {
  allowDuplicate?: boolean;
}

export async function createTaskWithResult(input: CreateTaskInput, options?: CreationOptions): Promise<CreateTaskResult> {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const sortOrder = nowMs;
  const schedule = normalizeTaskSchedule(input);
  const normalizedInput = {
    ...input,
    ...schedule,
    xpOverride: input.xpOverride === undefined ? undefined : normalizeTaskXp(input.xpOverride),
    bucket: suggestTaskBucket({ ...input, ...schedule, createdAt: now, updatedAt: now })
  };
  if (!options?.allowDuplicate) {
    const existingTasks = await repoListTasks();
    const duplicate = existingTasks.find((task) => isDuplicateTask(task, normalizedInput, nowMs));
    if (duplicate) return { id: duplicate.id, created: false };
  }
  const bucket = suggestTaskBucket({
    bucket: normalizedInput.bucket,
    rarity: normalizedInput.rarity,
    periodicity: normalizedInput.periodicity,
    deadline: normalizedInput.deadline,
    createdAt: now,
    updatedAt: now
  });

  const taskId = await repoCreateTask({
    ...normalizedInput,
    bucket,
    archived: false,
    sortOrder,
    createdAt: now,
    updatedAt: now
  });
  scheduleAppBadgeRefresh();
  return { id: taskId, created: true };
}

export async function createTask(input: CreateTaskInput): Promise<string> {
  return (await createTaskWithResult(input)).id;
}

export async function createTaskWithUndo(input: CreateTaskInput, options?: CreationOptions): Promise<CreateTaskResult & { undo?: TaskUndo }> {
  return db.transaction('rw', [db.tasks, db.appMeta, db.projects], async () => {
    const result = await createTaskWithResult(input, options);
    if (!result.created) return result;
    return { ...result, undo: await getCreationUndo(result.id) };
  });
}

export async function listTasks(): Promise<Task[]> {
  const tasks = await repoListTasks();
  const getSortValue = (task: Task) =>
    typeof task.sortOrder === 'number' ? task.sortOrder : Date.parse(task.createdAt ?? '') || 0;
  return tasks.sort((a, b) => getSortValue(b) - getSortValue(a));
}

export async function updateTask(expected: Task, changes: TaskChanges): Promise<TaskUndo> {
  const { undo } = await repoUpdateTasks([{ expected, changes }], 'snapshot');
  scheduleAppBadgeRefresh();
  return undo;
}

export async function updateTaskFields(updates: TaskUpdate[]): Promise<{ saved: Task[]; undo: TaskUndo }> {
  const result = await repoUpdateTasks(updates, 'changed-fields');
  scheduleAppBadgeRefresh();
  return result;
}

export async function deleteTask(expected: Task): Promise<TaskUndo> {
  const undo = await repoDeleteTask(expected);
  scheduleAppBadgeRefresh();
  return undo;
}

export async function undoTaskAction(action: TaskUndo): Promise<void> {
  await repoUndoTaskAction(action);
  scheduleAppBadgeRefresh();
}

export async function completeTask(
  taskId: string,
  occurredAt?: string
): Promise<LoggedTaskEventResult> {
  return logTaskEventByTaskId(taskId, 'TASK_DONE', occurredAt);
}

export async function undoComplete(
  taskId: string,
  occurredAt?: string
): Promise<LoggedTaskEventResult> {
  return logTaskEventByTaskId(taskId, 'TASK_UNDO', occurredAt);
}
