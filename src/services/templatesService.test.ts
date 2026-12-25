import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../entities/task/types';
import { TEMPLATES_KEY, type SavedTemplate } from '../entities/templates';
import { validateKnownAppMetaValue } from '../db/repositories/backupAppMetaValidation';
import { scheduleAppBadgeRefresh } from './appBadgeService';
import {
  createProjectWithTasks, deleteTemplate, DuplicateTemplateName, instantiateTask, listTemplates,
  saveTemplate, templateTask, TemplateChanged
} from './templatesService';

const { db, meta } = vi.hoisted(() => ({
  meta: new Map<string, unknown>(),
  db: {
    appMeta: {},
    projects: {},
    tasks: { bulkAdd: vi.fn() },
    transaction: vi.fn((_mode: string, _tables: unknown, run: () => unknown) => run())
  }
}));
vi.mock('../db', () => ({ db }));
vi.mock('../db/repositories/appMetaRepo', () => ({
  RESTORE_VERSION: 'local.restoreVersion',
  getAppMetaValue: (key: string) => meta.get(key),
  setAppMetaValue: (key: string, value: unknown) => meta.set(key, value)
}));
vi.mock('./projectsService', () => ({ createProject: async () => 'new-project' }));
vi.mock('./appBadgeService', () => ({ scheduleAppBadgeRefresh: vi.fn() }));

const source: Task = {
  id: 'old', projectId: 'old-project', title: 'Release', bucket: 'next', rarity: 'rare',
  periodicity: 'weekly', quota: { count: 2, per: 'week' }, allowedWeekdays: [1, 3],
  skillTags: ['Testing'], completionReward: 'Coffee', comment: 'Checklist', xpOverride: 9,
  progressEnabled: true, progressValue: 90, archived: true, sortOrder: 1,
  checklist: [
    { id: 'b', order: 1, text: 'Ship', done: false },
    { id: 'a', order: 0, text: 'Review', done: true }
  ],
  deadline: '2026-01-01T00:00:00.000Z', reminder: { offsetMinutes: 10 },
  createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-03-01T00:00:00.000Z'
};
const task = templateTask(source);

describe('local templates', () => {
  beforeEach(() => {
    meta.clear();
    vi.clearAllMocks();
  });

  it('keeps reusable settings and resets dates, progress and checklist identities', () => {
    expect(task).toEqual({
      title: 'Release', bucket: 'next', rarity: 'rare', periodicity: 'weekly',
      quota: { count: 2, per: 'week' }, allowedWeekdays: [1, 3], progressEnabled: true,
      skillTags: ['Testing'], completionReward: 'Coffee', comment: 'Checklist', xpOverride: 9,
      checklist: ['Review', 'Ship']
    });
    const copy = instantiateTask(task);
    expect(copy.progressValue).toBe(0);
    expect(copy.checklist).toEqual([
      { id: expect.any(String), order: 0, text: 'Review', done: false },
      { id: expect.any(String), order: 1, text: 'Ship', done: false }
    ]);
    expect(new Set([...source.checklist!, ...copy.checklist, ...instantiateTask(task).checklist]
      .map(item => item.id)).size).toBe(6);
    expect(templateTask({ ...source, quota: { per: 'week', count: 0 }, xpOverride: 42 }))
      .toMatchObject({ quota: { per: 'week', count: 1 }, xpOverride: 10 });
  });

  it('merges other entries and refuses a duplicate name or a stale deletion', async () => {
    const first = await saveTemplate('Release', { kind: 'task', task });
    const second = await saveTemplate('Release', { kind: 'project', title: 'Sprint', tasks: [task] });
    await expect(saveTemplate(' release ', { kind: 'task', task })).rejects.toThrow(DuplicateTemplateName);
    await expect(deleteTemplate({ ...first, name: 'stale' })).rejects.toThrow(TemplateChanged);
    expect(await listTemplates()).toEqual([second, first]);
    await deleteTemplate(first);
    expect(await listTemplates()).toEqual([second]);
    await expect(deleteTemplate(first)).rejects.toThrow(TemplateChanged);
    expect(db.transaction).toHaveBeenCalledWith('rw', db.appMeta, expect.any(Function));
  });

  it('validates nested templates and duplicate ids during a backup restore', () => {
    const project: SavedTemplate = { kind: 'project', id: 'sample', title: 'Sprint', name: 'Sprint', tasks: [task] };
    const validate = (value: unknown) => validateKnownAppMetaValue(TEMPLATES_KEY, value,
      message => { throw new Error(message); });
    expect(() => validate([project])).not.toThrow();
    for (const value of [[project, project], [{ ...project, tasks: [{ ...task, checklist: [{}] }] }],
      [{ ...project, tasks: [{ ...task, quota: { count: -2, per: 'week' } }] }]]) {
      expect(() => validate(value)).toThrow('invalid templates');
    }
  });

  it('creates ordered tasks under one new project without deduplicating repeated steps', async () => {
    await createProjectWithTasks({ title: 'New' }, [task, task], null);
    expect(db.transaction).toHaveBeenCalledWith('rw', [db.projects, db.tasks, db.appMeta], expect.any(Function));
    const [first, second] = db.tasks.bulkAdd.mock.calls[0][0] as Task[];
    expect(first.id).not.toBe(second.id);
    expect(first.sortOrder).toBeGreaterThan(second.sortOrder!);
    expect(first.checklist![0].id).not.toBe(second.checklist![0].id);
    for (const copy of [first, second]) {
      expect(copy).toMatchObject({ title: 'Release', projectId: 'new-project', archived: false, progressValue: 0 });
      expect(copy.deadline).toBeUndefined();
      expect(copy.reminder).toBeUndefined();
    }
    expect(scheduleAppBadgeRefresh).toHaveBeenCalledOnce();
  });

  it('propagates a failed batch to abort the project transaction', async () => {
    db.tasks.bulkAdd.mockRejectedValueOnce(new Error('storage full'));
    await expect(createProjectWithTasks({ title: 'New' }, [task], null)).rejects.toThrow('storage full');
    expect(scheduleAppBadgeRefresh).not.toHaveBeenCalled();
  });

  it('keeps an old project draft out of a restored database', async () => {
    meta.set('local.restoreVersion', 'restored');
    await expect(createProjectWithTasks({ title: 'Stale' }, [task], null)).rejects.toThrow(/restored/);
    expect(db.tasks.bulkAdd).not.toHaveBeenCalled();
  });
});
