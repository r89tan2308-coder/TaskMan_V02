import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbHarness = vi.hoisted(() => ({
  state: {
    createdProjects: [] as string[],
    createdTasks: [] as string[],
    transactionDepth: 0
  },
  db: {
    projects: { name: 'projects' },
    tasks: { name: 'tasks' },
    ledgerEvents: { name: 'ledgerEvents' },
    transaction: vi.fn()
  }
}));

vi.mock('../db', () => ({ db: dbHarness.db }));

vi.mock('../db/repositories/ledgerRepo', () => ({
  listEvents: vi.fn()
}));

vi.mock('./projectsService', () => ({
  createProject: vi.fn(),
  listProjects: vi.fn()
}));

vi.mock('./tasksService', () => ({
  createTaskWithResult: vi.fn(),
  listTasks: vi.fn()
}));

import { listEvents } from '../db/repositories/ledgerRepo';
import { createProject, listProjects } from './projectsService';
import { createTaskWithResult, listTasks } from './tasksService';
import {
  applyPlanImportSelection,
  buildPlanExportPayload,
  buildDefaultPlanImportSelection,
  formatDeadlineAsPlanDate,
  isPlanDateString,
  parsePlanDateToDeadline,
  preparePlanImportPreview,
  validatePlanImportPayload
} from './planTransferService';

const listEventsMock = vi.mocked(listEvents);
const listProjectsMock = vi.mocked(listProjects);
const createProjectMock = vi.mocked(createProject);
const listTasksMock = vi.mocked(listTasks);
const createTaskMock = vi.mocked(createTaskWithResult);

describe('planTransferService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbHarness.state.createdProjects = [];
    dbHarness.state.createdTasks = [];
    dbHarness.state.transactionDepth = 0;
    dbHarness.db.transaction.mockImplementation(
      async (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => {
        const previousProjects = [...dbHarness.state.createdProjects];
        const previousTasks = [...dbHarness.state.createdTasks];
        dbHarness.state.transactionDepth += 1;
        try {
          return await callback();
        } catch (error) {
          dbHarness.state.createdProjects = previousProjects;
          dbHarness.state.createdTasks = previousTasks;
          throw error;
        } finally {
          dbHarness.state.transactionDepth -= 1;
        }
      }
    );
    listEventsMock.mockResolvedValue([]);
    listProjectsMock.mockResolvedValue([]);
    createProjectMock.mockResolvedValue('project-created');
    listTasksMock.mockResolvedValue([]);
    createTaskMock.mockReset();
    createTaskMock.mockResolvedValue({ id: 'task-created', created: true });
  });

  it('validates plan date strings', () => {
    expect(isPlanDateString('2026-04-15')).toBe(true);
    expect(isPlanDateString('2026-02-30')).toBe(false);
    expect(isPlanDateString('15-04-2026')).toBe(false);
  });

  it.each(['archived', 'completed'] as const)('round-trips open tasks belonging to a %s project', async (status) => {
    listProjectsMock.mockResolvedValue([
      { id: 'project-linked', title: 'Linked project', status, createdAt: '2026-04-01T00:00:00.000Z' },
      { id: 'project-unused', title: 'Unused project', status, createdAt: '2026-04-01T00:00:00.000Z' }
    ]);
    listTasksMock.mockResolvedValue([{
      id: 'task-linked', title: 'Open task', projectId: 'project-linked', bucket: 'next',
      rarity: 'common', periodicity: 'one-time', createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z'
    }]);
    const exported = await buildPlanExportPayload();
    expect(exported.projects).toEqual([expect.objectContaining({ id: 'project-linked', status })]);
    listProjectsMock.mockResolvedValue([]);
    listTasksMock.mockResolvedValue([]);
    const preview = await preparePlanImportPreview(exported);
    expect(preview.tasks[0]).toMatchObject({ projectClientId: 'project-linked', projectMode: 'create' });
  });

  it('counts a task reused by the creation service as skipped', async () => {
    const preview = await preparePlanImportPreview({ schemaVersion: 1, createProjects: [], createTasks: [{
      title: 'Task created during preview', bucket: 'today', dueDate: null,
      periodicity: 'one-time', rarity: 'common', value: 5
    }] });
    createTaskMock.mockResolvedValue({ id: 'concurrent-task', created: false });
    const result = await applyPlanImportSelection(preview, buildDefaultPlanImportSelection(preview));
    expect(result).toMatchObject({ createdTasks: 0, skippedTasks: 1 });
  });

  it('imports selected tasks in different buckets as separate additions', async () => {
    const task = { title: 'Read', dueDate: null, periodicity: 'one-time', rarity: 'common', value: 5 };
    const preview = await preparePlanImportPreview({ schemaVersion: 1, createProjects: [], createTasks: [
      { ...task, bucket: 'today' }, { ...task, bucket: 'next' }
    ] });
    const result = await applyPlanImportSelection(preview, buildDefaultPlanImportSelection(preview));
    expect(createTaskMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ createdTasks: 2, skippedTasks: 0 });
  });

  it('converts due date to deadline and back', () => {
    const deadline = parsePlanDateToDeadline('2026-04-15');
    expect(deadline).toBeTruthy();
    expect(formatDeadlineAsPlanDate(deadline)).toBe('2026-04-15');
  });

  it('validates minimal import payload', () => {
    const payload = validatePlanImportPayload({
      schemaVersion: 1,
      createProjects: [{ clientId: 'proj-a', title: 'Alpha' }],
      createTasks: [
        {
          title: 'Task A',
          projectRef: 'proj-a',
          bucket: 'next',
          dueDate: '2026-04-15',
          periodicity: 'one-time',
          note: 'Some note',
          rarity: 'common',
          value: 5
        }
      ]
    });

    expect(payload.createProjects).toHaveLength(1);
    expect(payload.createTasks).toHaveLength(1);
    expect(payload.createTasks[0].value).toBe(5);
  });

  it('accepts the plan export format as an import source', () => {
    const payload = validatePlanImportPayload({
      schemaVersion: 1,
      exportedAt: '2026-04-24T09:00:00.000Z',
      timezone: 'Europe/Moscow',
      projects: [
        {
          id: 'project-a',
          title: 'Alpha',
          description: 'From export',
          status: 'active'
        }
      ],
      tasks: [
        {
          title: 'Task A',
          projectId: 'project-a',
          bucket: 'next',
          dueDate: '2026-04-15',
          periodicity: 'one-time',
          rarity: 'common',
          value: 5,
          status: 'open'
        }
      ]
    });

    expect(payload.createProjects).toEqual([
      {
        clientId: 'project-a',
        title: 'Alpha',
        description: 'From export'
      }
    ]);
    expect(payload.createTasks[0]).toMatchObject({
      title: 'Task A',
      projectRef: 'project-a',
      bucket: 'next'
    });
  });

  it('carries completionReward through plan export and import', async () => {
    listTasksMock.mockResolvedValue([
      {
        id: 'task-a',
        title: 'Sweep the room',
        bucket: 'today',
        deadline: undefined,
        periodicity: 'one-time',
        comment: 'Room floor',
        completionReward: 'Watch a cartoon',
        rarity: 'common',
        xpOverride: 5,
        archived: false,
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-01T00:00:00.000Z'
      }
    ]);

    const exported = await buildPlanExportPayload();

    expect(exported.tasks[0]).toMatchObject({
      title: 'Sweep the room',
      note: 'Room floor',
      completionReward: 'Watch a cartoon'
    });

    listTasksMock.mockResolvedValue([]);

    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [],
      createTasks: [
        {
          title: 'Sweep the room',
          bucket: 'today',
          dueDate: null,
          periodicity: 'one-time',
          note: 'Room floor',
          completionReward: ' Watch a cartoon ',
          rarity: 'common',
          value: 5
        }
      ]
    });

    expect(preview.payload.createTasks[0].completionReward).toBe('Watch a cartoon');
    expect(preview.tasks[0].completionReward).toBe('Watch a cartoon');

    await applyPlanImportSelection(preview, {
      projectClientIds: [],
      taskIds: ['task:0']
    });

    expect(createTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        completionReward: 'Watch a cartoon'
      })
    );
  });

  it('normalizes none periodicity to one-time', () => {
    const payload = validatePlanImportPayload({
      schemaVersion: 1,
      createProjects: [],
      createTasks: [
        {
          title: 'Task B',
          bucket: 'today',
          dueDate: null,
          periodicity: 'none',
          rarity: 'common',
          value: 2
        }
      ]
    });

    expect(payload.createTasks[0].periodicity).toBe('one-time');
  });


  it.each(['__proto__', 'constructor', 'toString'])(
    'rejects inherited periodicity alias %s',
    (periodicity) => {
      expect(() =>
        validatePlanImportPayload({
          schemaVersion: 1,
          createProjects: [],
          createTasks: [
            {
              title: 'Task B',
              bucket: 'today',
              dueDate: null,
              periodicity,
              rarity: 'common',
              value: 2
            }
          ]
        })
      ).toThrow(/periodicity/i);
    }
  );

  it.each([0, 0.1, 1.5, 11, Number.MAX_SAFE_INTEGER + 1])(
    'rejects out-of-range, unsafe, or fractional task value %s',
    (value) => {
      expect(() =>
        validatePlanImportPayload({
          schemaVersion: 1,
          createProjects: [],
          createTasks: [
            {
              title: 'Task B',
              bucket: 'today',
              dueDate: null,
              periodicity: 'one-time',
              rarity: 'common',
              value
            }
          ]
        })
      ).toThrow(/value/i);
    }
  );
  it('rejects invalid bucket values', () => {
    expect(() =>
      validatePlanImportPayload({
        schemaVersion: 1,
        createProjects: [],
        createTasks: [
          {
            title: 'Task A',
            bucket: 'later',
            dueDate: null,
            periodicity: 'one-time',
            rarity: 'common',
            value: 5
          }
        ]
      })
    ).toThrow(/bucket/i);
  });

  it('builds preview with existing and new project references', async () => {
    listProjectsMock.mockResolvedValue([
      {
        id: 'existing-project',
        title: 'Existing',
        description: 'Already here',
        status: 'active',
        createdAt: '2026-04-01T00:00:00.000Z'
      }
    ]);

    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [{ clientId: 'proj-a', title: 'Alpha' }],
      createTasks: [
        {
          title: 'Task A',
          projectRef: 'proj-a',
          bucket: 'today',
          dueDate: null,
          periodicity: 'one-time',
          rarity: 'common',
          value: 5
        },
        {
          title: 'Task B',
          projectRef: 'existing-project',
          bucket: 'next',
          dueDate: '2026-04-16',
          periodicity: 'weekly',
          rarity: 'rare',
          value: 8
        }
      ]
    });

    expect(preview.projects[0].mode).toBe('create');
    expect(preview.tasks[0].projectMode).toBe('create');
    expect(preview.tasks[1].projectMode).toBe('existing');
    expect(preview.tasks[1].projectTitle).toBe('Existing');
  });

  it('keeps project title and description boundaries when previewing and linking tasks', async () => {
    listProjectsMock.mockResolvedValue([{
      id: 'existing', title: 'A|B', description: 'C', status: 'active', createdAt: '2026-04-01T00:00:00.000Z'
    }]);
    const task = { title: 'Review', bucket: 'today', dueDate: null, periodicity: 'one-time', rarity: 'common', value: 5 };
    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [
        { clientId: 'new', title: 'A', description: 'B|C' },
        { clientId: 'matched', title: ' a|b ', description: ' c ' }
      ],
      createTasks: [{ ...task, projectRef: 'new' }, { ...task, projectRef: 'matched' }]
    });

    expect(preview.projects.map(project => project.mode)).toEqual(['create', 'reuse']);
    expect(preview.tasks.map(task => task.projectMode)).toEqual(['create', 'reuse']);
    const result = await applyPlanImportSelection(preview, buildDefaultPlanImportSelection(preview));
    expect(result).toMatchObject({ createdProjects: 1, reusedProjects: 1, createdTasks: 2 });
    expect(createProjectMock).toHaveBeenCalledWith({ title: 'A', description: 'B|C' });
    expect(createTaskMock.mock.calls.map(([input]) => input.projectId)).toEqual(['project-created', 'existing']);
  });

  it('distinguishes note and reward fields while skipping true duplicates in storage and the plan', async () => {
    const task = { title: 'Review', bucket: 'today', periodicity: 'one-time', rarity: 'common' } as const;
    listTasksMock.mockResolvedValue([{
      ...task, id: 'existing', comment: 'A|B', completionReward: 'C', xpOverride: 5,
      createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z'
    }]);
    const incoming = { ...task, dueDate: null, value: 5 };
    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [],
      createTasks: [
        { ...incoming, note: 'A', completionReward: 'B|C' },
        { ...incoming, note: ' a|b ', completionReward: 'c' },
        { ...incoming, note: 'a', completionReward: ' b|c ' }
      ]
    });

    const selection = buildDefaultPlanImportSelection(preview);
    expect(selection.taskIds).toEqual(['task:0', 'task:2']);
    const result = await applyPlanImportSelection(preview, selection);
    expect(result).toMatchObject({ createdTasks: 1, skippedTasks: 1 });
    expect(createTaskMock).toHaveBeenCalledTimes(1);
    expect(createTaskMock).toHaveBeenCalledWith(expect.objectContaining({ comment: 'A', completionReward: 'B|C' }));
  });

  it('does not mistake an existing project ID for a temporary project reference', async () => {
    const projectId = '__new-project:planned';
    listProjectsMock.mockResolvedValue([{
      id: projectId, title: 'Existing', status: 'active', createdAt: '2026-04-01T00:00:00.000Z'
    }]);
    const task = { title: 'Review', bucket: 'today', periodicity: 'one-time', rarity: 'common' } as const;
    listTasksMock.mockResolvedValue([{
      ...task, id: 'existing', projectId, xpOverride: 5,
      createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z'
    }]);
    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [{ clientId: 'planned', title: 'New project' }],
      createTasks: [{ ...task, projectRef: 'planned', dueDate: null, value: 5 }]
    });

    expect(preview.tasks[0].exactDuplicate).toBe(false);
    await applyPlanImportSelection(preview, buildDefaultPlanImportSelection(preview));
    expect(createTaskMock).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-created' }));
  });

  it('rejects preview when projectRef cannot be resolved', async () => {
    await expect(
      preparePlanImportPreview({
        schemaVersion: 1,
        createProjects: [],
        createTasks: [
          {
            title: 'Task A',
            projectRef: 'missing-project',
            bucket: 'today',
            dueDate: null,
            periodicity: 'one-time',
            rarity: 'common',
            value: 5
          }
        ]
      })
    ).rejects.toThrow(/ссылок на проекты/i);
  });

  it('excludes exact duplicate tasks from default selection', async () => {
    listTasksMock.mockResolvedValue([
      {
        id: 'existing-task',
        title: 'Task A',
        bucket: 'today',
        deadline: undefined,
        periodicity: 'one-time',
        comment: 'Same note',
        completionReward: 'Watch a cartoon',
        rarity: 'common',
        xpOverride: 5,
        archived: false,
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-01T00:00:00.000Z'
      }
    ]);

    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [],
      createTasks: [
        {
          title: 'Task A',
          bucket: 'today',
          dueDate: null,
          periodicity: 'one-time',
          note: 'Same note',
          completionReward: 'Watch a cartoon',
          rarity: 'common',
          value: 5
        }
      ]
    });

    const selection = buildDefaultPlanImportSelection(preview);

    expect(preview.tasks[0].exactDuplicate).toBe(true);
    expect(selection.taskIds).toHaveLength(0);
  });

  it('blocks selected tasks whose referenced project was deselected', async () => {
    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [{ clientId: 'proj-a', title: 'Alpha' }],
      createTasks: [
        {
          title: 'Task A',
          projectRef: 'proj-a',
          bucket: 'next',
          dueDate: null,
          periodicity: 'one-time',
          rarity: 'common',
          value: 5
        }
      ]
    });

    await expect(
      applyPlanImportSelection(preview, {
        projectClientIds: [],
        taskIds: ['task:0']
      })
    ).rejects.toThrow(/ссылок на проекты/i);
  });

  it('imports only selected projects and tasks', async () => {
    createProjectMock.mockResolvedValue('new-project-id');

    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [
        { clientId: 'proj-a', title: 'Alpha' },
        { clientId: 'proj-b', title: 'Beta' }
      ],
      createTasks: [
        {
          title: 'Task A',
          projectRef: 'proj-a',
          bucket: 'today',
          dueDate: '2026-04-16',
          periodicity: 'one-time',
          rarity: 'rare',
          value: 7
        },
        {
          title: 'Task B',
          bucket: 'backlog',
          dueDate: null,
          periodicity: 'monthly',
          rarity: 'common',
          value: 3
        }
      ]
    });

    const result = await applyPlanImportSelection(preview, {
      projectClientIds: ['proj-a'],
      taskIds: ['task:0']
    });

    expect(createProjectMock).toHaveBeenCalledTimes(1);
    expect(createProjectMock).toHaveBeenCalledWith({
      title: 'Alpha',
      description: undefined
    });
    expect(createTaskMock).toHaveBeenCalledTimes(1);
    expect(createTaskMock).toHaveBeenCalledWith({
      title: 'Task A',
      projectId: 'new-project-id',
      bucket: 'today',
      deadline: expect.any(String),
      periodicity: 'one-time',
      comment: undefined,
      rarity: 'rare',
      xpOverride: 7
    });
    expect(result.createdProjects).toBe(1);
    expect(dbHarness.db.transaction).toHaveBeenCalledWith(
      'rw',
      [dbHarness.db.projects, dbHarness.db.tasks, dbHarness.db.ledgerEvents],
      expect.any(Function)
    );
    expect(result.createdTasks).toBe(1);
  });

  it('rolls back created projects and tasks when a task write fails', async () => {
    createProjectMock.mockImplementation(async ({ title }) => {
      expect(dbHarness.state.transactionDepth).toBeGreaterThan(0);
      const id = `created-${title}`;
      dbHarness.state.createdProjects.push(id);
      return id;
    });
    createTaskMock.mockImplementation(async ({ title }) => {
      expect(dbHarness.state.transactionDepth).toBeGreaterThan(0);
      dbHarness.state.createdTasks.push(title);
      throw new Error('task write failed');
    });

    const preview = await preparePlanImportPreview({
      schemaVersion: 1,
      createProjects: [{ clientId: 'proj-a', title: 'Alpha' }],
      createTasks: [
        {
          title: 'Task A',
          projectRef: 'proj-a',
          bucket: 'today',
          dueDate: null,
          periodicity: 'one-time',
          rarity: 'common',
          value: 5
        }
      ]
    });

    await expect(
      applyPlanImportSelection(preview, {
        projectClientIds: ['proj-a'],
        taskIds: ['task:0']
      })
    ).rejects.toThrow('task write failed');

    expect(dbHarness.state.createdProjects).toEqual([]);
    expect(dbHarness.state.createdTasks).toEqual([]);
    expect(dbHarness.db.transaction).toHaveBeenCalledTimes(1);
  });
});
