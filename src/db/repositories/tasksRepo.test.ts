import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../entities/task/types';
import type { LedgerEvent } from '../../entities/ledger/types';
import type { AppMetaRecord } from '../schema';

const { records, events, meta, db } = vi.hoisted(() => {
  const records = new Map<string, Task>();
  const events = new Map<string, LedgerEvent>();
  const meta = new Map<string, AppMetaRecord>();
  const tasks = {
    get: async (id: string) => structuredClone(records.get(id)),
    add: async (task: Task) => {
      if (records.has(task.id)) throw new Error('Duplicate task');
      records.set(task.id, structuredClone(task));
    },
    put: async (task: Task) => records.set(task.id, structuredClone(task)),
    delete: async (id: string) => records.delete(id)
  };
  const appMeta = {
    get: async (key: string) => meta.get(key),
    put: async (entry: AppMetaRecord) => meta.set(entry.key, entry)
  };
  const ledgerEvents = {
    add: vi.fn(async (event: LedgerEvent) => events.set(event.id, structuredClone(event))),
    get: async (id: string) => events.get(id),
    delete: async (id: string) => events.delete(id),
    where: () => ({
      equals: (taskId: string) => ({ first: async () => [...events.values()].find(event => event.taskId === taskId) })
    })
  };
  const dailyLogs = { where: () => ({ equals: () => ({ first: async () => undefined }) }) };
  const projects = { get: async () => undefined };
  const transaction = vi.fn(async (_mode: string, _tables: unknown[], work: () => Promise<unknown>) => {
    const snapshot = new Map(records);
    try {
      return await work();
    } catch (error) {
      records.clear();
      for (const [id, task] of snapshot) records.set(id, task);
      throw error;
    }
  });
  return { records, events, meta, db: { tasks, appMeta, projects, ledgerEvents, dailyLogs, transaction } };
});

vi.mock('../index', () => ({ db }));
import { createTask, deleteTask, getCreationUndo, MissingProjectError, TaskConflictError, undoTaskAction, updateTasks } from './tasksRepo';

const original: Task = {
  id: 'task-a', title: 'Plan the week', bucket: 'today', rarity: 'common',
  periodicity: 'one-time', sortOrder: 1, createdAt: '2026-01-01T12:00:00Z', updatedAt: '2026-01-01T12:00:00Z'
};

describe('concurrent task writes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    records.clear();
    events.clear();
    meta.clear();
    records.set(original.id, structuredClone(original));
  });

  it('checks project existence atomically when creating and reassigning tasks', async () => {
    await expect(createTask({ ...original, id: 'new-task', projectId: 'missing' }))
      .rejects.toBeInstanceOf(MissingProjectError);
    expect(db.transaction).toHaveBeenCalledWith('rw', [db.tasks, db.projects], expect.any(Function));
    await expect(updateTasks([{ expected: original, changes: { projectId: 'missing' } }], 'snapshot'))
      .rejects.toBeInstanceOf(MissingProjectError);
    expect(db.transaction).toHaveBeenCalledWith('rw', [db.tasks, db.appMeta, db.projects], expect.any(Function));
    expect([...records.values()]).toEqual([original]);
  });

  it('rejects edits and deletes of a restored snapshot even when timestamps match', async () => {
    const restored = { ...original, title: 'Restored title' };
    records.set(original.id, restored);
    const edit = { expected: original, changes: { title: 'Stale edit' } };
    await expect(updateTasks([edit], 'snapshot')).rejects.toBeInstanceOf(TaskConflictError);
    await expect(deleteTask(original)).rejects.toBeInstanceOf(TaskConflictError);
    expect(records.get(original.id)).toEqual(restored);
  });

  it('never recreates a task removed in another window', async () => {
    await deleteTask(original);
    await expect(updateTasks([{ expected: original, changes: { title: 'Old draft' } }], 'snapshot'))
      .rejects.toBeInstanceOf(TaskConflictError);
    await expect(updateTasks([{ expected: original, changes: { sortOrder: 2 } }], 'changed-fields'))
      .rejects.toBeInstanceOf(TaskConflictError);
    expect(records.size).toBe(0);
  });

  it('applies a reorder to current records and rejects conflicting order changes', async () => {
    const second = { ...original, id: 'task-b', sortOrder: 2 };
    records.set(second.id, second);
    await updateTasks([{ expected: original, changes: { title: 'Updated title' } }], 'snapshot');
    const reorder = [
      { expected: original, changes: { sortOrder: 2 } },
      { expected: second, changes: { sortOrder: 1 } }
    ];
    db.transaction.mockClear();
    const { undo } = await updateTasks(reorder, 'changed-fields');
    expect(db.transaction).toHaveBeenCalledExactlyOnceWith('rw', [db.tasks, db.appMeta], expect.any(Function));
    expect(records.get(original.id)).toMatchObject({ title: 'Updated title', sortOrder: 2 });
    expect(records.get(second.id)).toMatchObject({ sortOrder: 1 });
    await expect(updateTasks(reorder, 'changed-fields')).rejects.toBeInstanceOf(TaskConflictError);
    await undoTaskAction(undo);
    expect(records.get(original.id)).toMatchObject({ title: 'Updated title', sortOrder: 1 });
    expect(records.get(second.id)).toEqual(second);
  });

  it('restores every edited field including optional values absent before the action', async () => {
    const changes = { title: 'Renamed', comment: 'New text', progressEnabled: true };
    const { undo } = await updateTasks([{ expected: original, changes }], 'snapshot');
    await undoTaskAction(undo);
    expect(records.get(original.id)).toEqual(original);
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
  });

  it('rejects a stale reorder as a whole, even if a later row was the only one edited', async () => {
    const second = { ...original, id: 'second', sortOrder: 2 };
    records.set(second.id, second);
    const { undo, saved } = await updateTasks([
      { expected: original, changes: { sortOrder: 2 } },
      { expected: second, changes: { sortOrder: 1 } }
    ], 'changed-fields');
    const edited = { ...saved[1], title: 'Changed elsewhere' };
    records.set(second.id, edited);
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    expect(records.get(original.id)).toEqual(saved[0]);
    expect(records.get(second.id)).toEqual(edited);
  });

  it('restores a deleted task and removes only its original deletion event', async () => {
    events.set('done', {
      id: 'done', note: 'TASK_DONE', kind: 'task', taskId: original.id, deltaXp: 5, createdAt: original.createdAt
    });
    const undo = await deleteTask(original);
    expect(db.transaction).toHaveBeenCalledWith('rw', [db.tasks, db.ledgerEvents, db.appMeta], expect.any(Function));
    expect([...events.values()][1]).toMatchObject({ note: 'TASK_DELETE', taskId: original.id, deltaXp: 0 });
    await undoTaskAction(undo);
    expect(records.get(original.id)).toEqual(original);
    expect([...events.keys()]).toEqual(['done']);
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
  });

  it('does not delete the task when writing the deletion event fails', async () => {
    db.ledgerEvents.add.mockRejectedValueOnce(new Error('Storage full'));
    await expect(deleteTask(original)).rejects.toThrow('Storage full');
    expect(records.get(original.id)).toEqual(original);
  });

  it('rejects a deletion undo after restoring the same backup or reusing the task ID', async () => {
    const undo = await deleteTask(original);
    const replacement = { ...original, title: 'Different task' };
    records.set(original.id, replacement);
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    expect(records.get(original.id)).toEqual(replacement);
    records.clear();
    meta.clear();
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    expect(records.size).toBe(0);
    expect(events.size).toBe(1);
  });

  it('does not restore a task after its deletion entry has been removed', async () => {
    const undo = await deleteTask(original);
    events.clear();
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    expect(records.size).toBe(0);
  });

  it('undoes creation only while no history or concurrent task edits depend on it', async () => {
    const undo = await getCreationUndo(original.id);
    events.set('done', {
      id: 'done', note: 'TASK_DONE', kind: 'task', taskId: original.id, deltaXp: 5, createdAt: original.createdAt
    });
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    events.clear();
    records.set(original.id, { ...original, title: 'New title' });
    await expect(undoTaskAction(undo)).rejects.toBeInstanceOf(TaskConflictError);
    records.set(original.id, original);
    await undoTaskAction(undo);
    expect(records.size).toBe(0);
  });
});
