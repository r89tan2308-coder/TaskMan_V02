import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../entities/task/types';

vi.mock('../db/repositories/tasksRepo', () => ({
  createTask: vi.fn(),
  deleteTask: vi.fn(),
  getCreationUndo: vi.fn(),
  listTasks: vi.fn(),
  updateTasks: vi.fn()
}));

vi.mock('../db', () => ({
  db: { tasks: {}, appMeta: {}, transaction: (_mode: string, _tables: unknown[], run: () => unknown) => run() }
}));

vi.mock('./appBadgeService', () => ({
  scheduleAppBadgeRefresh: vi.fn()
}));

import {
  createTask as repoCreateTask,
  getCreationUndo,
  listTasks as repoListTasks,
  updateTasks as repoUpdateTasks
} from '../db/repositories/tasksRepo';
import { createTask, createTaskWithResult, createTaskWithUndo, updateTask } from './tasksService';

const repoCreateTaskMock = vi.mocked(repoCreateTask);
const repoListTasksMock = vi.mocked(repoListTasks);
const repoUpdateTasksMock = vi.mocked(repoUpdateTasks);

const now = '2026-06-26T08:00:00.000Z';

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-existing',
  title: 'Sweep the room',
  bucket: 'today',
  rarity: 'common',
  periodicity: 'one-time',
  archived: false,
  createdAt: now,
  updatedAt: now,
  ...overrides
});

describe('tasksService completionReward persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    vi.clearAllMocks();
    repoListTasksMock.mockResolvedValue([]);
    repoCreateTaskMock.mockResolvedValue('task-created');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes completionReward when creating a task', async () => {
    await createTask({
      title: 'Sweep the room',
      bucket: 'today',
      rarity: 'common',
      periodicity: 'one-time',
      completionReward: 'Watch a cartoon'
    });

    expect(repoCreateTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Sweep the room',
        completionReward: 'Watch a cartoon'
      })
    );
  });

  it('normalizes newly created task XP to the canonical 1-10 scale', async () => {
    await createTask({
      title: 'Legacy import',
      bucket: 'today',
      rarity: 'legendary',
      periodicity: 'one-time',
      xpOverride: 100
    });

    expect(repoCreateTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Legacy import',
        rarity: 'legendary',
        xpOverride: 10
      })
    );
  });

  it('preserves completionReward when updating a task', async () => {
    const original = makeTask();
    const changes = { completionReward: '20 minutes of gaming' };
    const after = { ...original, ...changes };
    const undo = { kind: 'update' as const, generation: 'current', changes: [{ before: original, after }] };
    repoUpdateTasksMock.mockResolvedValueOnce({ saved: [after], undo });
    expect(await updateTask(original, changes)).toEqual(undo);
    expect(repoUpdateTasksMock).toHaveBeenCalledWith([{ expected: original, changes }], 'snapshot');
  });

  it('only provides a creation undo for a new task, never a duplicate', async () => {
    const task = makeTask({ id: 'task-created' });
    const undo = { kind: 'create' as const, generation: 'current', task };
    vi.mocked(getCreationUndo).mockResolvedValueOnce(undo);
    const input = { title: task.title, rarity: task.rarity, periodicity: task.periodicity, bucket: task.bucket };
    expect(await createTaskWithUndo(input)).toEqual({ id: task.id, created: true, undo });
    repoListTasksMock.mockResolvedValueOnce([task]);
    expect(await createTaskWithUndo(input)).toEqual({ id: task.id, created: false });
    expect(getCreationUndo).toHaveBeenCalledExactlyOnceWith(task.id);
  });

  it('uses completionReward when detecting duplicate quick creates', async () => {
    repoListTasksMock.mockResolvedValue([
      makeTask({
        completionReward: 'Coffee'
      })
    ]);

    const createdId = await createTask({
      title: 'Sweep the room',
      bucket: 'today',
      rarity: 'common',
      periodicity: 'one-time',
      completionReward: 'Watch a cartoon'
    });

    expect(createdId).toBe('task-created');
    expect(repoCreateTaskMock).toHaveBeenCalledTimes(1);

    repoCreateTaskMock.mockClear();
    repoListTasksMock.mockResolvedValue([
      makeTask({
        completionReward: 'Watch a cartoon'
      })
    ]);

    const duplicateId = await createTask({
      title: 'Sweep the room',
      bucket: 'today',
      rarity: 'common',
      periodicity: 'one-time',
      completionReward: 'Watch a cartoon'
    });

    expect(duplicateId).toBe('task-existing');
    expect(repoCreateTaskMock).not.toHaveBeenCalled();
  });

  it('can repeat a template immediately and undo the new task independently', async () => {
    const original = makeTask();
    const copy = makeTask({ id: 'task-created' });
    repoListTasksMock.mockResolvedValue([original]);
    const undo = { kind: 'create' as const, generation: 'current', task: copy };
    vi.mocked(getCreationUndo).mockResolvedValueOnce(undo);
    const { title, rarity, periodicity, bucket } = original;
    expect(await createTaskWithUndo({ title, rarity, periodicity, bucket }, { allowDuplicate: true }))
      .toEqual({ id: copy.id, created: true, undo });
    expect(getCreationUndo).toHaveBeenCalledExactlyOnceWith(copy.id);
  });

  it('distinguishes checklist, quota and reminder changes from an accidental double submit', async () => {
    const item = { text: 'Sweep', order: 0, done: false, id: 'original' };
    const original = makeTask({ checklist: [item], quota: { count: 2, per: 'week' } });
    repoListTasksMock.mockResolvedValue([original]);
    const { title, rarity, periodicity, bucket, quota } = original;
    const input = { title, rarity, periodicity, bucket, quota, checklist: [{ ...item, id: 'retry' }] };
    expect(await createTask(input)).toBe(original.id);
    expect(await createTask({ ...input, checklist: [{ ...item, text: 'Wash' }] })).toBe('task-created');
    expect(await createTask({ ...input, quota: { count: 3, per: 'week' } })).toBe('task-created');
    expect(await createTask({ ...input, reminder: { offsetMinutes: 5 } })).toBe('task-created');
  });

  it('keeps quick creates with the same title when their projects differ', async () => {
    repoListTasksMock.mockResolvedValue([
      makeTask({
        projectId: 'project-a'
      })
    ]);

    const createdId = await createTask({
      title: 'Sweep the room',
      projectId: 'project-b',
      bucket: 'today',
      rarity: 'common',
      periodicity: 'one-time'
    });

    expect(createdId).toBe('task-created');
    expect(repoCreateTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Sweep the room',
        projectId: 'project-b'
      })
    );
  });

  it('creates distinct tasks for different buckets and reports duplicate outcomes', async () => {
    repoListTasksMock.mockResolvedValue([makeTask()]);
    const input = { title: 'Sweep the room', rarity: 'common' as const, periodicity: 'one-time' as const };

    expect(await createTaskWithResult({ ...input, bucket: 'next' })).toEqual({
      id: 'task-created', created: true
    });
    expect(repoCreateTaskMock).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'next' }));
    repoCreateTaskMock.mockClear();
    expect(await createTaskWithResult({ ...input, bucket: 'today' })).toEqual({
      id: 'task-existing', created: false
    });
    expect(repoCreateTaskMock).not.toHaveBeenCalled();
  });

  it('compares the effective default bucket during quick-create deduplication', async () => {
    repoListTasksMock.mockResolvedValue([makeTask({ bucket: 'inbox' })]);
    expect(await createTaskWithResult({
      title: 'Sweep the room', rarity: 'common', periodicity: 'one-time'
    })).toEqual({ id: 'task-existing', created: false });
    expect(repoCreateTaskMock).not.toHaveBeenCalled();
  });
});
