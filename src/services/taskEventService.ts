import { db } from '../db';
import { addEvent, listEvents } from '../db/repositories/ledgerRepo';
import { getProject as repoGetProject, updateProject as repoUpdateProject } from '../db/repositories/projectsRepo';
import { getTask as repoGetTask, listTasks as repoListTasks } from '../db/repositories/tasksRepo';
import { LedgerEvent } from '../entities/ledger/types';
import { Task } from '../entities/task/types';
import { getProjectCompletionBonusXp } from '../logic/projectBonus';
import { getProjectTasks, isProjectCompleted } from '../logic/projects';
import { buildTaskStatusById } from '../logic/taskStatus';
import { xpForTask } from '../logic/xp';
import { scheduleAppBadgeRefresh } from './appBadgeService';

export type TaskEventType = 'TASK_DONE' | 'TASK_UNDO' | 'TASK_MISSED';

export interface ProjectCompletionBonusAward {
  projectId: string;
  projectTitle: string;
  bonusXp: number;
  awardedAt: string;
  eventId: string;
}

export interface LoggedTaskEventResult {
  event: LedgerEvent;
  projectBonus: ProjectCompletionBonusAward | null;
}

export interface TaskEventOptions {
  reversesEventId?: string;
}

const generateId = (): string => {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
  if (uuid) return uuid;
  const rand = Math.random().toString(16).slice(2);
  const time = Date.now().toString(16);
  return `${time}-${rand}-${Math.random().toString(16).slice(2, 10)}`;
};

const toIsoTimestamp = (occurredAt?: string | number | Date) => {
  if (occurredAt instanceof Date) return occurredAt.toISOString();
  if (typeof occurredAt === 'number') return new Date(occurredAt).toISOString();
  if (typeof occurredAt === 'string' && occurredAt.trim()) {
    const parsed = Date.parse(occurredAt);
    return Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
  }
  return new Date().toISOString();
};

const isUndoTaskEvent = (event: LedgerEvent) =>
  event.note === 'TASK_UNDO' ||
  event.note === 'undo' ||
  event.meta?.eventType === 'TASK_UNDO';

const isDoneTaskEvent = (event: LedgerEvent) => {
  if (
    isUndoTaskEvent(event) ||
    event.note === 'TASK_MISSED' ||
    event.meta?.eventType === 'TASK_MISSED'
  ) {
    return false;
  }
  if (event.note === 'TASK_DONE' || event.meta?.eventType === 'TASK_DONE') return true;
  return event.deltaXp > 0;
};

const findUndoTargetEvent = (
  events: LedgerEvent[],
  taskId: string,
  requestedEventId?: string
) => {
  const reversedEventIds = new Set<string>();
  const doneEvents: LedgerEvent[] = [];
  const orderedEvents = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.kind === 'task' && event.taskId === taskId)
    .sort((left, right) => {
      const leftTime = Date.parse(left.event.createdAt);
      const rightTime = Date.parse(right.event.createdAt);
      if (!Number.isNaN(leftTime) && !Number.isNaN(rightTime) && leftTime !== rightTime) {
        return leftTime - rightTime;
      }
      return left.index - right.index;
    });

  for (const { event } of orderedEvents) {
    if (isDoneTaskEvent(event)) {
      doneEvents.push(event);
      continue;
    }
    if (!isUndoTaskEvent(event)) continue;

    const explicitTargetId = event.meta?.reversesEventId;
    if (typeof explicitTargetId === 'string' && explicitTargetId) {
      reversedEventIds.add(explicitTargetId);
      continue;
    }

    for (let index = doneEvents.length - 1; index >= 0; index -= 1) {
      const candidate = doneEvents[index];
      if (reversedEventIds.has(candidate.id)) continue;
      reversedEventIds.add(candidate.id);
      break;
    }
  }

  if (requestedEventId) {
    const requested = doneEvents.find((event) => event.id === requestedEventId);
    return requested && !reversedEventIds.has(requested.id) ? requested : null;
  }

  for (let index = doneEvents.length - 1; index >= 0; index -= 1) {
    const candidate = doneEvents[index];
    if (!reversedEventIds.has(candidate.id)) return candidate;
  }
  return null;
};

const buildTaskEvent = (
  task: Task,
  eventType: TaskEventType,
  createdAt: string,
  undoTarget?: LedgerEvent
): LedgerEvent => {
  const baseXp = xpForTask(task);
  const deltaXp =
    eventType === 'TASK_DONE'
      ? baseXp
      : eventType === 'TASK_UNDO' && undoTarget
        ? -undoTarget.deltaXp
        : -baseXp;
  return {
    id: generateId(),
    kind: 'task',
    taskId: task.id,
    deltaXp,
    createdAt,
    note: eventType,
    meta: {
      eventType,
      refId: task.id,
      projectId: task.projectId ?? null,
      ...(undoTarget ? { reversesEventId: undoTarget.id } : {})
    }
  };
};

const maybeAwardProjectCompletionBonus = async (
  task: Task,
  createdAt: string
): Promise<ProjectCompletionBonusAward | null> => {
  if (!task.projectId) return null;
  const project = await repoGetProject(task.projectId);
  if (!project || project.completionBonusAwardedAt || typeof project.completionBonusXp === 'number') {
    return null;
  }

  const [tasks, events] = await Promise.all([repoListTasks(), listEvents()]);
  const taskStatusById = buildTaskStatusById(tasks, events);
  if (!isProjectCompleted(tasks, taskStatusById, project.id)) {
    return null;
  }

  const projectTasks = getProjectTasks(tasks, project.id);
  const bonusXp = getProjectCompletionBonusXp(projectTasks);
  if (bonusXp === null) {
    return null;
  }

  const bonusEvent: LedgerEvent = {
    id: generateId(),
    kind: 'adjustment',
    deltaXp: bonusXp,
    createdAt,
    note: 'PROJECT_COMPLETION_BONUS',
    meta: {
      eventType: 'PROJECT_COMPLETION_BONUS',
      projectId: project.id,
      title: project.title,
      bonusXp
    }
  };

  await addEvent(bonusEvent);
  await repoUpdateProject({
    ...project,
    completedAt: project.completedAt ?? createdAt,
    completionBonusXp: bonusXp,
    completionBonusAwardedAt: createdAt,
    completionBonusEventId: bonusEvent.id
  });

  return {
    projectId: project.id,
    projectTitle: project.title,
    bonusXp,
    awardedAt: createdAt,
    eventId: bonusEvent.id
  };
};

export async function logTaskEvent(
  task: Task,
  eventType: TaskEventType,
  occurredAt?: string | number | Date,
  options: TaskEventOptions = {}
): Promise<LoggedTaskEventResult> {
  const createdAt = toIsoTimestamp(occurredAt);
  let event!: LedgerEvent;
  let projectBonus: ProjectCompletionBonusAward | null = null;

  await db.transaction('rw', [db.tasks, db.projects, db.ledgerEvents], async () => {
    const undoTarget =
      eventType === 'TASK_UNDO'
        ? findUndoTargetEvent(await listEvents(), task.id, options.reversesEventId)
        : undefined;
    if (eventType === 'TASK_UNDO' && !undoTarget) {
      throw new Error('No completed task event is available to undo');
    }

    event = buildTaskEvent(task, eventType, createdAt, undoTarget ?? undefined);
    await addEvent(event);
    projectBonus =
      eventType === 'TASK_DONE' ? await maybeAwardProjectCompletionBonus(task, createdAt) : null;
  });

  scheduleAppBadgeRefresh();
  return { event, projectBonus };
}

export async function logTaskEventByTaskId(
  taskId: string,
  eventType: TaskEventType,
  occurredAt?: string | number | Date,
  options?: TaskEventOptions
): Promise<LoggedTaskEventResult> {
  const task = await repoGetTask(taskId);
  if (!task) throw new Error('Task not found');
  return logTaskEvent(task, eventType, occurredAt, options);
}
