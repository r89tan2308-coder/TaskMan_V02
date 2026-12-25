import { db } from '../index';
import { Task } from '../../entities/task/types';
import { ensureTaskBucket } from '../../entities/task/buckets';
import type { LedgerEvent } from '../../entities/ledger/types';
import { getAppMetaValue, setAppMetaValue, TASK_UNDO_GENERATION } from './appMetaRepo';
import { addEvent, deleteEvent } from './ledgerRepo';

const generateId = (): string => {
  const uuid = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : undefined;
  if (uuid) return uuid;
  const rand = Math.random().toString(16).slice(2);
  const time = Date.now().toString(16);
  return `${time}-${rand}-${Math.random().toString(16).slice(2, 10)}`;
};

export async function createTask(task: Omit<Task, 'id'> & Partial<Pick<Task, 'id'>>): Promise<string> {
  const id = task.id ?? generateId();
  const row = ensureTaskBucket({ ...task, id } as Task);
  if (row.projectId != null) {
    await db.transaction('rw', [db.tasks, db.projects], async () => {
      await requireProject(row.projectId);
      await db.tasks.add(row);
    });
  } else {
    await db.tasks.add(row);
  }
  return id;
}

export type TaskChanges = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>>;
export interface TaskUpdate {
  expected: Task;
  changes: TaskChanges;
}

export type TaskUndo =
  | { kind: 'create'; generation: string; task: Task }
  | { kind: 'update'; generation: string; changes: { before: Task; after: Task }[] }
  | { kind: 'delete'; generation: string; task: Task; event: LedgerEvent };

// Called inside the same transaction as the change. No task snapshots go into appMeta.
async function undoGeneration(): Promise<string> {
  const existing = await getAppMetaValue<string>(TASK_UNDO_GENERATION);
  if (existing) return existing;
  const generation = generateId();
  await setAppMetaValue(TASK_UNDO_GENERATION, generation);
  return generation;
}

export class TaskConflictError extends Error {
  constructor() {
    super('The task changed or was deleted.');
    this.name = 'TaskConflictError';
  }
}

export class MissingProjectError extends TaskConflictError {}

async function requireProject(id?: string | null) {
  if (id != null && (!id.trim() || !await db.projects.get(id))) throw new MissingProjectError();
}

async function requireUnchangedTask(expected: Task, fields?: (keyof Task)[]): Promise<Task> {
  const current = await getTask(expected.id);
  if (!current || current.createdAt !== expected.createdAt) throw new TaskConflictError();
  // Compare values as well as timestamps: an imported snapshot can reuse updatedAt.
  const keys = fields ?? new Set(Object.keys({ ...expected, ...current }) as (keyof Task)[]);
  for (const key of keys) {
    if (JSON.stringify(current[key]) !== JSON.stringify(expected[key])) throw new TaskConflictError();
  }
  return current;
}

export async function updateTasks(
  updates: TaskUpdate[],
  match: 'snapshot' | 'changed-fields'
): Promise<{ saved: Task[]; undo: TaskUndo }> {
  const tables = updates.some(({ changes }) => changes.projectId != null)
    ? [db.tasks, db.appMeta, db.projects] : [db.tasks, db.appMeta];
  return db.transaction('rw', tables, async () => {
    const revisions: { before: Task; after: Task }[] = [];
    for (const { expected, changes } of updates) {
      const fields = match === 'changed-fields' ? Object.keys(changes) as (keyof Task)[] : undefined;
      const current = await requireUnchangedTask(expected, fields);
      if (changes.projectId != null) await requireProject(changes.projectId);
      const next = ensureTaskBucket({ ...current, ...changes, updatedAt: new Date().toISOString() });
      await db.tasks.put(next);
      // A reorder can have a stale title in the UI. Undo the actual stored change.
      revisions.push({ before: current, after: next });
    }
    const undo: TaskUndo = { kind: 'update', generation: await undoGeneration(), changes: revisions };
    return { saved: revisions.map(revision => revision.after), undo };
  });
}

export async function getTask(id: string): Promise<Task | undefined> {
  const task = await db.tasks.get(id);
  return task ? ensureTaskBucket(task) : undefined;
}

export async function listTasks(): Promise<Task[]> {
  const tasks = await db.tasks.toArray();
  return tasks.map((task) => ensureTaskBucket(task));
}

export async function deleteTask(expected: Task): Promise<TaskUndo> {
  return db.transaction('rw', [db.tasks, db.ledgerEvents, db.appMeta], async () => {
    const task = await requireUnchangedTask(expected);
    const event: LedgerEvent = {
      id: generateId(),
      kind: 'adjustment',
      taskId: task.id,
      deltaXp: 0,
      createdAt: new Date().toISOString(),
      note: 'TASK_DELETE',
      meta: { eventType: 'TASK_DELETE', refId: task.id, title: task.title }
    };
    await db.tasks.delete(task.id);
    await addEvent(event);
    return { kind: 'delete', generation: await undoGeneration(), task, event };
  });
}

export async function getCreationUndo(id: string): Promise<TaskUndo> {
  const task = await getTask(id);
  if (!task) throw new TaskConflictError();
  return { kind: 'create', generation: await undoGeneration(), task };
}

export async function undoTaskAction(action: TaskUndo): Promise<void> {
  const tables = [db.tasks, db.projects, db.ledgerEvents, db.dailyLogs, db.appMeta];
  await db.transaction('rw', tables, async () => {
    if (await getAppMetaValue(TASK_UNDO_GENERATION) !== action.generation) throw new TaskConflictError();
    if (action.kind === 'create') {
      const task = await requireUnchangedTask(action.task);
      // Another tab may already have started logging work against this new task.
      const [event, log] = await Promise.all([
        db.ledgerEvents.where('taskId').equals(task.id).first(),
        db.dailyLogs.where('taskId').equals(task.id).first()
      ]);
      if (event || log) throw new TaskConflictError();
      await db.tasks.delete(task.id);
      return;
    }

    if (action.kind === 'delete') {
      const { task, event } = action;
      const stored = await db.ledgerEvents.get(event.id);
      if (JSON.stringify(stored) !== JSON.stringify(event) || await getTask(task.id)) {
        throw new TaskConflictError();
      }
      if (task.projectId && !await db.projects.get(task.projectId)) throw new TaskConflictError();
      await db.tasks.add(task);
      await deleteEvent(event.id);
      return;
    }

    for (const { before, after } of action.changes) {
      await requireUnchangedTask(after);
      if (before.projectId && before.projectId !== after.projectId && !await db.projects.get(before.projectId)) {
        throw new TaskConflictError();
      }
      await db.tasks.put(before);
    }
  });
}
