import { db } from '../db';
import { addEvent, listEvents, listEventsForTask } from '../db/repositories/ledgerRepo';
import { getProject as repoGetProject, updateProject as repoUpdateProject } from '../db/repositories/projectsRepo';
import { getTask as repoGetTask, listTasks as repoListTasks } from '../db/repositories/tasksRepo';
import { LedgerEvent } from '../entities/ledger/types';
import { Task } from '../entities/task/types';
import { getProjectCompletionBonusXp } from '../logic/projectBonus';
import { getProjectTasks, isProjectCompleted } from '../logic/projects';
import { getLatestTaskEventsByDay, linkedUndoIds, parseEventTimestamp } from '../logic/taskEventHistory';
import {
  buildTaskStatusById,
  getLatestEventForTaskPeriod,
  getTaskPeriodKey,
  isSameLocalDate,
  isDoneEvent,
  isMissedEvent,
  isUndoEvent
} from '../logic/taskStatus';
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
  applied: boolean;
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
  const now = Date.now();
  const time = occurredAt === undefined ? now
    : typeof occurredAt === 'string' ? Date.parse(occurredAt)
    : new Date(occurredAt).getTime();
  if (!Number.isFinite(time) || time > now) {
    throw new RangeError('Invalid or future task event date');
  }
  return new Date(time).toISOString();
};

const findUndoTargetEvent = (events: LedgerEvent[], requestedId: string) => {
  const target = events.find(event => event.id === requestedId && isDoneEvent(event));
  return target && !linkedUndoIds(events).has(target.id) ? target : undefined;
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
  const alreadyAwarded = events.some(
    (event) =>
      (event.note === 'PROJECT_COMPLETION_BONUS' ||
        event.meta?.eventType === 'PROJECT_COMPLETION_BONUS') &&
      event.meta?.projectId === project.id
  );
  if (alreadyAwarded) return null;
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
  task: Pick<Task, 'id'>,
  eventType: TaskEventType,
  occurredAt?: string | number | Date,
  options: TaskEventOptions = {}
): Promise<LoggedTaskEventResult> {
  const createdAt = toIsoTimestamp(occurredAt);
  let event!: LedgerEvent;
  let projectBonus: ProjectCompletionBonusAward | null = null;
  let applied = false;

  await db.transaction('rw', [db.tasks, db.projects, db.ledgerEvents], async () => {
    const currentTask = await repoGetTask(task.id);
    if (!currentTask) throw new Error('Task not found');
    const events = await listEventsForTask(currentTask.id);
    const date = new Date(createdAt);
    const latest = getLatestEventForTaskPeriod(currentTask, events, date);
    if (latest && eventType !== 'TASK_UNDO') {
      const matches = eventType === 'TASK_DONE' ? isDoneEvent : isMissedEvent;
      if (matches(latest)) {
        event = latest;
        return;
      }
      // A later skip can hide a backdated completion (and vice versa). Resolve
      // targeted undos before checking the dates, even if the undo came later.
      if (parseEventTimestamp(latest.createdAt) > date.getTime()) {
        const period = getTaskPeriodKey(currentTask, date);
        const existing = getLatestTaskEventsByDay(events).find(previous => {
          const day = new Date(parseEventTimestamp(previous.createdAt));
          if (getTaskPeriodKey(currentTask, day) !== period) return false;
          return matches(previous) || (isSameLocalDate(day, date) && day > date && !isUndoEvent(previous));
        });
        if (existing) {
          event = existing;
          return;
        }
      }
    }

    const undoTargetId = options.reversesEventId ??
      (latest && !isUndoEvent(latest) && !isMissedEvent(latest) && isDoneEvent(latest)
        ? latest.id
        : undefined);
    const undoTarget =
      eventType === 'TASK_UNDO' && undoTargetId
        ? findUndoTargetEvent(events, undoTargetId)
        : undefined;
    if (eventType === 'TASK_UNDO' && !undoTarget) {
      throw new Error('No completed task event is available to undo');
    }

    event = buildTaskEvent(currentTask, eventType, createdAt, undoTarget ?? undefined);
    const previousSequence = events.reduce((maximum, existing) => {
      const sequence = existing.meta?.sequence;
      return existing.kind === 'task' && existing.taskId === currentTask.id &&
        typeof sequence === 'number' && Number.isSafeInteger(sequence)
        ? Math.max(maximum, sequence)
        : maximum;
    }, 0);
    event.meta = { ...event.meta, sequence: previousSequence + 1 };
    await addEvent(event);
    projectBonus =
      eventType === 'TASK_DONE' ? await maybeAwardProjectCompletionBonus(currentTask, createdAt) : null;
    applied = true;
  });

  if (applied) scheduleAppBadgeRefresh();
  return { event, projectBonus, applied };
}

export async function logTaskEventByTaskId(
  taskId: string,
  eventType: TaskEventType,
  occurredAt?: string | number | Date,
  options?: TaskEventOptions
): Promise<LoggedTaskEventResult> {
  return logTaskEvent({ id: taskId }, eventType, occurredAt, options);
}
