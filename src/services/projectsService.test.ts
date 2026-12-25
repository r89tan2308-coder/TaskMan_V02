import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../entities/project/types';

const harness = vi.hoisted(() => ({
  project: undefined as Project | undefined,
  inTransaction: false,
  db: { projects: { name: 'projects' }, appMeta: { get: vi.fn() }, transaction: vi.fn() },
  getProject: vi.fn(),
  updateProject: vi.fn()
}));

vi.mock('../db', () => ({ db: harness.db }));
vi.mock('../db/repositories/projectsRepo', () => ({
  getProject: harness.getProject,
  updateProject: harness.updateProject,
  createProject: vi.fn(),
  listProjects: vi.fn()
}));

import { updateProject } from './projectsService';
import { EditConflictError } from './editConflict';
import { RestoreConflictError } from './restoreVersion';

const initialProject: Project = {
  id: 'project-1',
  title: 'Release',
  description: 'Original description',
  status: 'active',
  createdAt: '2026-06-26T08:00:00.000Z'
};

describe('project edits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.project = { ...initialProject };
    harness.inTransaction = false;
    harness.db.transaction.mockImplementation(async (_mode, _table, operation) => {
      harness.inTransaction = true;
      try {
        return await operation();
      } finally {
        harness.inTransaction = false;
      }
    });
    harness.getProject.mockImplementation(async () => {
      expect(harness.inTransaction).toBe(true);
      return harness.project ? { ...harness.project } : undefined;
    });
    harness.updateProject.mockImplementation(async (project: Project) => {
      expect(harness.inTransaction).toBe(true);
      harness.project = { ...project };
    });
  });

  it('preserves a bonus awarded after an editor opened while saving the requested fields', async () => {
    const editorSnapshot = { ...initialProject };
    const awardFields = {
      completedAt: '2026-06-26T09:00:00.000Z',
      completionBonusAwardedAt: '2026-06-26T09:00:00.000Z',
      completionBonusXp: 3,
      completionBonusEventId: 'bonus-1'
    };
    harness.project = { ...initialProject, ...awardFields };

    await updateProject(editorSnapshot, {
      title: ' Edited release ',
      description: ' Updated description ',
      status: 'paused'
    }, null);

    expect(harness.project).toEqual({
      ...initialProject,
      ...awardFields,
      title: 'Edited release',
      description: 'Updated description',
      status: 'paused'
    });
  });

  it('does not resurrect a project removed since the editor opened', async () => {
    harness.project = undefined;

    await expect(updateProject(initialProject, initialProject, null)).rejects.toThrow('Project not found');
    expect(harness.updateProject).not.toHaveBeenCalled();
  });

  it('does not copy bonus fields from an obsolete editor into a replacement project', async () => {
    const obsolete: Project = {
      ...initialProject,
      title: 'Edited',
      completionBonusXp: 50,
      completionBonusEventId: 'obsolete-bonus',
      completionBonusAwardedAt: '2026-06-26T09:00:00.000Z'
    };
    await updateProject(initialProject, obsolete, null);

    expect(harness.project).toEqual({ ...initialProject, title: 'Edited', completedAt: undefined });
  });

  it('combines separate edits and allows both tabs to choose the same status', async () => {
    harness.project = { ...initialProject, title: 'Renamed', status: 'paused' };
    await updateProject(initialProject, { ...initialProject, description: '', status: 'paused' }, null);
    expect(harness.project).toMatchObject({ title: 'Renamed', description: undefined, status: 'paused' });
  });

  it('rejects an entire stale edit if one field conflicts', async () => {
    harness.project = { ...initialProject, title: 'Remote' };
    await expect(updateProject(initialProject, {
      ...initialProject, title: 'Local', description: 'New'
    }, null)).rejects.toBeInstanceOf(EditConflictError);
    expect(harness.updateProject).not.toHaveBeenCalled();
  });

  it('rejects a project editor from before a database replacement even if the same project exists', async () => {
    harness.db.appMeta.get.mockResolvedValueOnce({ value: 'restored' });
    await expect(updateProject(initialProject, initialProject, null)).rejects.toBeInstanceOf(RestoreConflictError);
    expect(harness.updateProject).not.toHaveBeenCalled();
  });
});
