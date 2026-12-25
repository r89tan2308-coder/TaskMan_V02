import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Project } from '../entities/project/types';
import type { Task } from '../entities/task/types';

const harness = vi.hoisted(() => {
  const state = {
    events: [] as LedgerEvent[],
    project: undefined as Project | undefined,
    tasks: [] as Task[],
    transactionDepth: 0,
    outsideTransactionCalls: [] as string[]
  };

  const db = {
    tasks: { name: 'tasks' },
    projects: { name: 'projects' },
    ledgerEvents: { name: 'ledgerEvents' },
    transaction: vi.fn()
  };

  return {
    state,
    db,
    addEvent: vi.fn(),
    listEvents: vi.fn(),
    getProject: vi.fn(),
    updateProject: vi.fn(),
    getTask: vi.fn(),
    listTasks: vi.fn(),
    scheduleAppBadgeRefresh: vi.fn()
  };
});

vi.mock('../db', () => ({
  db: harness.db
}));

vi.mock('../db/repositories/ledgerRepo', () => ({
  addEvent: harness.addEvent,
  listEvents: harness.listEvents,
  listEventsForTask: async (id: string) =>
    (await harness.listEvents()).filter((event: LedgerEvent) => event.kind === 'task' && event.taskId === id)
}));

vi.mock('../db/repositories/projectsRepo', () => ({
  getProject: harness.getProject,
  updateProject: harness.updateProject
}));

vi.mock('../db/repositories/tasksRepo', () => ({
  getTask: harness.getTask,
  listTasks: harness.listTasks
}));

vi.mock('./appBadgeService', () => ({
  scheduleAppBadgeRefresh: harness.scheduleAppBadgeRefresh
}));

import { logTaskEvent } from './taskEventService';
import { buildTaskStatusById } from '../logic/taskStatus';

const now = '2026-06-26T08:00:00.000Z';

const makeTask = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  title: `Task ${id}`,
  projectId: 'project-1',
  bucket: 'today',
  rarity: 'common',
  periodicity: 'one-time',
  archived: false,
  createdAt: now,
  updatedAt: now,
  ...overrides
});

const makeDoneEvent = (taskId: string): LedgerEvent => ({
  id: `done-${taskId}`,
  kind: 'task',
  taskId,
  deltaXp: 5,
  createdAt: now,
  note: 'TASK_DONE',
  meta: { eventType: 'TASK_DONE', projectId: 'project-1' }
});

const cloneProject = (project: Project | undefined) =>
  project ? { ...project } : undefined;

const runTransaction = async <T>(callback: () => Promise<T>): Promise<T> => {
  const previousEvents = [...harness.state.events];
  const previousProject = cloneProject(harness.state.project);
  harness.state.transactionDepth += 1;

  try {
    return await callback();
  } catch (error) {
    harness.state.events = previousEvents;
    harness.state.project = previousProject;
    throw error;
  } finally {
    harness.state.transactionDepth -= 1;
  }
};

const recordOutsideTransaction = (operation: string) => {
  if (harness.state.transactionDepth === 0) {
    harness.state.outsideTransactionCalls.push(operation);
  }
};

describe('taskEventService project completion transaction', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // The examples below include corrections through 10:00 UTC.
    vi.setSystemTime(new Date('2026-06-26T10:00:00.000Z'));
    vi.clearAllMocks();

    harness.state.events = [makeDoneEvent('task-1'), makeDoneEvent('task-2')];
    harness.state.project = {
      id: 'project-1',
      title: 'Release project',
      status: 'active',
      createdAt: now
    };
    harness.state.tasks = [makeTask('task-1'), makeTask('task-2'), makeTask('task-3')];
    harness.state.transactionDepth = 0;
    harness.state.outsideTransactionCalls = [];

    harness.db.transaction.mockImplementation(
      async (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) =>
        runTransaction(callback)
    );
    harness.addEvent.mockImplementation(async (event: LedgerEvent) => {
      recordOutsideTransaction('addEvent');
      harness.state.events.push(event);
    });
    harness.listEvents.mockImplementation(async () => {
      recordOutsideTransaction('listEvents');
      return [...harness.state.events];
    });
    harness.getProject.mockImplementation(async () => {
      recordOutsideTransaction('getProject');
      return cloneProject(harness.state.project);
    });
    harness.updateProject.mockImplementation(async (project: Project) => {
      recordOutsideTransaction('updateProject');
      harness.state.project = { ...project };
    });
    harness.getTask.mockImplementation(async (taskId: string) => {
      recordOutsideTransaction('getTask');
      const task = harness.state.tasks.find((entry) => entry.id === taskId);
      return task ? { ...task } : undefined;
    });
    harness.listTasks.mockImplementation(async () => {
      recordOutsideTransaction('listTasks');
      return [...harness.state.tasks];
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('commits the task event, bonus event, and project marker in one read-write transaction', async () => {
    const result = await logTaskEvent(harness.state.tasks[2], 'TASK_DONE', now);

    expect(harness.db.transaction).toHaveBeenCalledTimes(1);
    expect(harness.db.transaction).toHaveBeenCalledWith(
      'rw',
      [harness.db.tasks, harness.db.projects, harness.db.ledgerEvents],
      expect.any(Function)
    );
    expect(harness.state.outsideTransactionCalls).toEqual([]);

    const bonusEvents = harness.state.events.filter(
      (event) => event.note === 'PROJECT_COMPLETION_BONUS'
    );
    expect(bonusEvents).toHaveLength(1);
    expect(harness.state.project).toMatchObject({
      completedAt: now,
      completionBonusXp: 3,
      completionBonusAwardedAt: now,
      completionBonusEventId: bonusEvents[0].id
    });
    expect(result.projectBonus).toEqual({
      projectId: 'project-1',
      projectTitle: 'Release project',
      bonusXp: 3,
      awardedAt: now,
      eventId: bonusEvents[0].id
    });
    expect(harness.scheduleAppBadgeRefresh).toHaveBeenCalledTimes(1);
  });

  it('rolls back both ledger writes when marking the project fails', async () => {
    const startingEvents = [...harness.state.events];
    harness.updateProject.mockRejectedValueOnce(new Error('project write failed'));

    await expect(logTaskEvent(harness.state.tasks[2], 'TASK_DONE', now)).rejects.toThrow(
      'project write failed'
    );

    expect(harness.state.events).toEqual(startingEvents);
    expect(harness.state.project).not.toHaveProperty('completionBonusAwardedAt');
    expect(harness.scheduleAppBadgeRefresh).not.toHaveBeenCalled();
  });

  it('awards only one bonus when concurrent completion transactions race', async () => {
    let transactionTail: Promise<unknown> = Promise.resolve();
    harness.db.transaction.mockImplementation(
      (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => {
        const transaction = transactionTail.then(() => runTransaction(callback));
        transactionTail = transaction.then(
          () => undefined,
          () => undefined
        );
        return transaction;
      }
    );

    const results = await Promise.all([
      logTaskEvent(harness.state.tasks[2], 'TASK_DONE', now),
      logTaskEvent(harness.state.tasks[2], 'TASK_DONE', now)
    ]);

    const bonusEvents = harness.state.events.filter(
      (event) => event.note === 'PROJECT_COMPLETION_BONUS'
    );
    expect(bonusEvents).toHaveLength(1);
    expect(harness.state.events.filter((event) => event.taskId === 'task-3')).toHaveLength(1);
    expect(results.map((result) => result.applied)).toEqual([true, false]);
    expect(results.filter((result) => result.projectBonus !== null)).toHaveLength(1);
    expect(harness.state.project?.completionBonusEventId).toBe(bonusEvents[0].id);
    expect(harness.state.outsideTransactionCalls).toEqual([]);

    await logTaskEvent(harness.state.tasks[2], 'TASK_UNDO', '2026-06-26T09:00:00.000Z');
    expect(buildTaskStatusById(harness.state.tasks, harness.state.events)['task-3']).toBe('pending');
    expect(harness.state.events.filter((event) => event.taskId === 'task-3')
      .reduce((total, event) => total + event.deltaXp, 0)).toBe(0);
  });

  it('undoes the original completion delta after the task XP value changes', async () => {
    const completion = makeDoneEvent('task-3');
    harness.state.events = [completion];
    const editedTask = makeTask('task-3', { xpOverride: 10 });
    harness.state.tasks[2] = editedTask;

    const result = await logTaskEvent(
      editedTask,
      'TASK_UNDO',
      '2026-06-26T09:00:00.000Z',
      { reversesEventId: completion.id }
    );

    expect(result.event.deltaXp).toBe(-completion.deltaXp);
    expect(result.event.meta).toMatchObject({
      eventType: 'TASK_UNDO',
      reversesEventId: completion.id
    });
    expect(harness.state.events.reduce((sum, event) => sum + event.deltaXp, 0)).toBe(0);
  });

  it('does not allow the same completion event to be undone twice', async () => {
    const completion = makeDoneEvent('task-3');
    harness.state.events = [completion];
    const task = makeTask('task-3', { xpOverride: 10 });

    await logTaskEvent(task, 'TASK_UNDO', '2026-06-26T09:00:00.000Z', {
      reversesEventId: completion.id
    });
    const committedEvents = [...harness.state.events];

    await expect(
      logTaskEvent(task, 'TASK_UNDO', '2026-06-26T10:00:00.000Z', {
        reversesEventId: completion.id
      })
    ).rejects.toThrow(/available to undo/i);

    expect(harness.state.events).toEqual(committedEvents);
    expect(harness.scheduleAppBadgeRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not charge a second penalty for the same missed occurrence', async () => {
    const task = harness.state.tasks[2];
    const first = await logTaskEvent(task, 'TASK_MISSED', now);
    const retry = await logTaskEvent(task, 'TASK_MISSED', '2026-06-26T09:00:00.000Z');

    expect(first.applied).toBe(true);
    expect(retry).toMatchObject({ applied: false, event: { id: first.event.id } });
    expect(harness.state.events.filter((event) => event.taskId === task.id)).toHaveLength(1);
    expect(harness.scheduleAppBadgeRefresh).toHaveBeenCalledTimes(1);
  });

  it.each(['TASK_DONE', 'TASK_MISSED'] as const)('deduplicates a backdated %s before the opposite mark', async kind => {
    const task = makeTask('task-3', { projectId: undefined });
    harness.state.tasks[2] = task;
    await logTaskEvent(task, kind === 'TASK_DONE' ? 'TASK_MISSED' : 'TASK_DONE', now);
    const original = await logTaskEvent(task, kind, '2026-06-25T08:00:00Z');
    expect(original.applied).toBe(true);
    for (const hour of [7, 8, 9]) {
      const retry = await logTaskEvent(task, kind, `2026-06-25T0${hour}:00:00Z`);
      expect(retry).toMatchObject({ applied: false, event: { id: original.event.id } });
    }
    expect(harness.addEvent).toHaveBeenCalledTimes(2);
    if (kind === 'TASK_DONE') {
      await logTaskEvent(task, 'TASK_UNDO', now, { reversesEventId: original.event.id });
      expect((await logTaskEvent(task, kind, original.event.createdAt)).applied).toBe(true);
    }
  });

  it.each([Date.parse('2026-06-26T10:00:00.001Z'), '2026-07-01', 'bad date', '', new Date(NaN)])(
    'rejects invalid and future dates before writing XP (%s)', async value => {
      for (const kind of ['TASK_DONE', 'TASK_MISSED', 'TASK_UNDO'] as const) {
        await expect(logTaskEvent(harness.state.tasks[2], kind, value)).rejects.toBeInstanceOf(RangeError);
      }
      expect(harness.addEvent).not.toHaveBeenCalled();
    }
  );

  it('uses the stored XP and project instead of a stale task snapshot', async () => {
    const staleTask = harness.state.tasks[2];
    harness.state.tasks[2] = { ...staleTask, xpOverride: 9, projectId: undefined };

    const result = await logTaskEvent(staleTask, 'TASK_DONE', now);

    expect(result.event).toMatchObject({ deltaXp: 9, meta: { projectId: null } });
    expect(result.projectBonus).toBeNull();
    expect(harness.state.outsideTransactionCalls).toEqual([]);
  });

  it('refuses to record an event for a task deleted since the UI loaded it', async () => {
    const staleTask = harness.state.tasks.pop()!;

    await expect(logTaskEvent(staleTask, 'TASK_DONE', now)).rejects.toThrow('Task not found');
    expect(harness.addEvent).not.toHaveBeenCalled();
  });

  it('allows daily occurrences on different dates, including backdated logging', async () => {
    const task = makeTask('task-3', { periodicity: 'daily', projectId: undefined });
    harness.state.tasks[2] = task;
    const yesterday = '2026-06-25T08:00:00.000Z';

    await logTaskEvent(task, 'TASK_DONE', now);
    const backdated = await logTaskEvent(task, 'TASK_DONE', yesterday);
    const retry = await logTaskEvent(task, 'TASK_DONE', yesterday);

    expect(backdated.applied).toBe(true);
    expect(retry.applied).toBe(false);
    expect(harness.state.events.filter((event) => event.taskId === task.id)).toHaveLength(2);
  });

  it('does not let a second default undo reverse an earlier daily occurrence', async () => {
    const task = makeTask('task-3', { periodicity: 'daily', projectId: undefined });
    harness.state.tasks[2] = task;
    const yesterday = await logTaskEvent(task, 'TASK_DONE', '2026-06-25T08:00:00.000Z');
    await logTaskEvent(task, 'TASK_DONE', now);
    await logTaskEvent(task, 'TASK_UNDO', '2026-06-26T09:00:00.000Z');
    const committedEvents = [...harness.state.events];

    await expect(logTaskEvent(task, 'TASK_UNDO', '2026-06-26T10:00:00.000Z'))
      .rejects.toThrow(/available to undo/i);
    expect(harness.state.events).toEqual(committedEvents);
    expect(harness.state.events.some((event) => event.meta?.reversesEventId === yesterday.event.id)).toBe(false);
  });

  it('supports explicit historical undo followed by redo at the original timestamp', async () => {
    const task = makeTask('task-3', { periodicity: 'daily', projectId: undefined });
    harness.state.tasks[2] = task;
    const yesterday = '2026-06-25T08:00:00.000Z';
    const original = await logTaskEvent(task, 'TASK_DONE', yesterday);
    await logTaskEvent(task, 'TASK_UNDO', now, { reversesEventId: original.event.id });
    const redo = await logTaskEvent(task, 'TASK_DONE', yesterday);

    expect(redo.applied).toBe(true);
    expect(redo.event.meta?.sequence).toBe(3);
    expect(buildTaskStatusById([task], harness.state.events, new Date(yesterday))[task.id]).toBe('completed');
    expect(harness.state.events.filter((event) => event.taskId === task.id)
      .reduce((total, event) => total + event.deltaXp, 0)).toBe(5);
  });

  it('keeps same-time corrections ordered even when storage returns rows in reverse order', async () => {
    const task = makeTask('task-3', { projectId: undefined });
    harness.state.tasks[2] = task;
    await logTaskEvent(task, 'TASK_DONE', now);
    await logTaskEvent(task, 'TASK_MISSED', now);
    harness.state.events.reverse();
    const retry = await logTaskEvent(task, 'TASK_MISSED', now);

    expect(retry.applied).toBe(false);
    expect(buildTaskStatusById([task], harness.state.events)[task.id]).toBe('missed');
    expect(harness.state.events.filter((event) => event.taskId === task.id)).toHaveLength(2);
  });

  it('does not award a second project bonus if its stored marker was lost', async () => {
    const priorBonus: LedgerEvent = {
      id: 'prior-project-bonus',
      kind: 'adjustment',
      deltaXp: 3,
      createdAt: now,
      note: 'PROJECT_COMPLETION_BONUS',
      meta: { eventType: 'PROJECT_COMPLETION_BONUS', projectId: 'project-1' }
    };
    harness.state.events.push(priorBonus);

    const result = await logTaskEvent(harness.state.tasks[2], 'TASK_DONE', now);

    expect(result.applied).toBe(true);
    expect(result.projectBonus).toBeNull();
    expect(harness.state.events.filter((event) => event.note === 'PROJECT_COMPLETION_BONUS'))
      .toEqual([priorBonus]);
  });
});
