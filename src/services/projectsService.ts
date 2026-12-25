import {
  createProject as repoCreateProject,
  getProject as repoGetProject,
  listProjects as repoListProjects,
  updateProject as repoUpdateProject
} from '../db/repositories/projectsRepo';
import { Project, ProjectStatus } from '../entities/project/types';
import { db } from '../db';
import { EditConflictError, mergeField } from './editConflict';
import { assertRestoreVersion } from './restoreVersion';

const PROJECT_STATUS_ORDER: Record<ProjectStatus, number> = {
  active: 0,
  paused: 1,
  completed: 2,
  archived: 3
};

export interface CreateProjectInput {
  title: string;
  description?: string;
  status?: ProjectStatus;
}

const normalizeProjectText = (value?: string) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const normalizeCompletedAt = (status: ProjectStatus, completedAt?: string) => {
  if (status !== 'completed') return completedAt;
  return completedAt ?? new Date().toISOString();
};

export async function createProject(input: CreateProjectInput): Promise<string> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Project title is required');
  }

  const status = input.status ?? 'active';
  return repoCreateProject({
    title,
    description: normalizeProjectText(input.description),
    status,
    createdAt: new Date().toISOString(),
    completedAt: normalizeCompletedAt(status)
  });
}

export async function updateProject(
  original: Project,
  draft: Pick<Project, 'title' | 'description' | 'status'>,
  restoreVersion: string | null
): Promise<void> {
  const title = draft.title.trim();
  if (!title) {
    throw new Error('Project title is required');
  }

  await db.transaction('rw', [db.projects, db.appMeta], async () => {
    await assertRestoreVersion(restoreVersion);
    const current = await repoGetProject(original.id);
    if (!current || current.createdAt !== original.createdAt) throw new EditConflictError('Project not found');
    const status = mergeField(original.status, draft.status, current.status);
    await repoUpdateProject({
      ...current,
      title: mergeField(original.title.trim(), title, current.title),
      description: mergeField(normalizeProjectText(original.description), normalizeProjectText(draft.description), current.description),
      status,
      completedAt: normalizeCompletedAt(status, current.completedAt)
    });
  });
}

export async function listProjects(): Promise<Project[]> {
  const projects = await repoListProjects();
  return [...projects].sort((left, right) => {
    const statusDelta = PROJECT_STATUS_ORDER[left.status] - PROJECT_STATUS_ORDER[right.status];
    if (statusDelta !== 0) return statusDelta;
    const leftCreatedAt = Date.parse(left.createdAt);
    const rightCreatedAt = Date.parse(right.createdAt);
    if (!Number.isNaN(leftCreatedAt) && !Number.isNaN(rightCreatedAt) && leftCreatedAt !== rightCreatedAt) {
      return rightCreatedAt - leftCreatedAt;
    }
    return left.title.localeCompare(right.title, 'ru-RU');
  });
}

export async function getProject(projectId: string): Promise<Project | undefined> {
  return repoGetProject(projectId);
}
