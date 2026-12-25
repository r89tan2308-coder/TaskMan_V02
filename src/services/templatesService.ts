import { db } from '../db';
import { getAppMetaValue, setAppMetaValue } from '../db/repositories/appMetaRepo';
import { TEMPLATES_KEY, validTemplates, type SavedTemplate, type TemplateContent, type TemplateTask } from '../entities/templates';
import type { Task } from '../entities/task/types';
import { normalizeTaskSchedule } from '../entities/task/buckets';
import { normalizeTaskXp } from '../logic/xp';
import { createProject, type CreateProjectInput } from './projectsService';
import { scheduleAppBadgeRefresh } from './appBadgeService';
import { assertRestoreVersion } from './restoreVersion';

const newId = () => globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;

type TaskSource = Pick<Task, keyof TemplateTask>;

// Copy only reusable settings in either direction, never a task identity, date or history.
function settings(task: Omit<TaskSource, 'checklist'>) {
  return {
    title: task.title.trim(),
    bucket: task.bucket,
    rarity: task.rarity,
    ...normalizeTaskSchedule(task),
    xpOverride: normalizeTaskXp(task.xpOverride),
    comment: task.comment?.trim() || undefined,
    completionReward: task.completionReward?.trim() || undefined,
    skillTags: task.skillTags?.map(tag => tag.trim()).filter(Boolean),
    progressEnabled: Boolean(task.progressEnabled),
    quota: task.quota && { count: Math.max(1, task.quota.count), per: task.quota.per }
  };
}

export function templateTask(source: TaskSource): TemplateTask {
  return {
    ...settings(source),
    checklist: [...(source.checklist ?? [])].sort((a, b) => a.order - b.order)
      .map(item => item.text.trim()).filter(Boolean)
  };
}

export function instantiateTask(source: TemplateTask) {
  return {
    ...settings(source),
    progressValue: source.progressEnabled ? 0 : undefined,
    checklist: source.checklist.map((text, order) => ({ text, order, done: false, id: newId() }))
  };
}

export class DuplicateTemplateName extends Error {}
export class TemplateChanged extends Error {}

export async function listTemplates(): Promise<SavedTemplate[]> {
  const items = await getAppMetaValue<unknown>(TEMPLATES_KEY);
  if (items === undefined) return [];
  if (!validTemplates(items)) throw new Error('Invalid templates');
  return items;
}

export async function saveTemplate(name: string, content: TemplateContent) {
  const entry: SavedTemplate = { ...content, id: newId(), name: name.trim() };
  if (!validTemplates([entry])) throw new Error('Invalid template');
  return db.transaction('rw', db.appMeta, async () => {
    const items = await listTemplates();
    if (items.some(item => item.kind === entry.kind && item.name.toLowerCase() === entry.name.toLowerCase())) {
      throw new DuplicateTemplateName();
    }
    await setAppMetaValue(TEMPLATES_KEY, [entry, ...items]);
    return entry;
  });
}

export async function deleteTemplate(expected: SavedTemplate) {
  await db.transaction('rw', db.appMeta, async () => {
    const items = await listTemplates();
    const current = items.find(item => item.id === expected.id);
    if (JSON.stringify(current) !== JSON.stringify(expected)) throw new TemplateChanged();
    await setAppMetaValue(TEMPLATES_KEY, items.filter(item => item.id !== expected.id));
  });
}

export async function createProjectWithTasks(
  project: CreateProjectInput, tasks: TemplateTask[], restoreVersion: string | null
) {
  const projectId = await db.transaction('rw', [db.projects, db.tasks, db.appMeta], async () => {
    await assertRestoreVersion(restoreVersion);
    const id = await createProject(project);
    const created = Date.now();
    const stamp = new Date(created).toISOString();
    // Keep repeated titles as separate steps. One batch avoids scanning the full
    // database for accidental double-submissions for every task in a template.
    if (tasks.length) await db.tasks.bulkAdd(tasks.map((task, index): Task => ({
      ...instantiateTask(task), id: newId(), projectId: id, archived: false,
      createdAt: stamp, updatedAt: stamp, sortOrder: created - index
    })));
    return id;
  });
  if (tasks.length) scheduleAppBadgeRefresh();
  return projectId;
}
