import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../entities/task/types';

vi.mock('../db/repositories/tasksRepo', () => ({
  createTask: vi.fn(),
  deleteTask: vi.fn(),
  listTasks: vi.fn(),
  updateTask: vi.fn()
}));

vi.mock('./appBadgeService', () => ({
  scheduleAppBadgeRefresh: vi.fn()
}));

import {
  createTask as repoCreateTask,
  listTasks as repoListTasks,
  updateTask as repoUpdateTask
} from '../db/repositories/tasksRepo';
import { createTask, updateTask } from './tasksService';

const repoCreateTaskMock = vi.mocked(repoCreateTask);
const repoListTasksMock = vi.mocked(repoListTasks);
const repoUpdateTaskMock = vi.mocked(repoUpdateTask);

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
    await updateTask(
      makeTask({
        completionReward: '20 minutes of gaming'
      })
    );

    expect(repoUpdateTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-existing',
        completionReward: '20 minutes of gaming',
        updatedAt: now
      })
    );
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
});
