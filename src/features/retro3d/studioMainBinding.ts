import type { Project } from '../../entities/project/types';
import type { Reward } from '../../entities/reward/types';
import type { Periodicity, Task, TaskBucket } from '../../entities/task/types';
import type { TodayOverviewStats } from '../../logic/todayOverviewStats';
import { xpForTask } from '../../logic/xp';
import type { Retro3DTaskBinding, Retro3DTodayBinding } from './types';

export interface StudioMainCompletedEntry {
  task: Task;
  eventId: string;
  xpDelta: number;
  completedAtLabel?: string;
}

export interface StudioMainBindingInput {
  dateLabel: string;
  activeQueue: TaskBucket;
  queueLabels: Readonly<Record<TaskBucket, string>>;
  periodicityLabels: Readonly<Record<Periodicity, string>>;
  queueCounts: Readonly<Record<TaskBucket, number>>;
  overview: TodayOverviewStats;
  completedTodayCount: number;
  dailyXp: number;
  xpBalance: number;
  visibleTasks: readonly Task[];
  completedToday: readonly StudioMainCompletedEntry[];
  completedHistory?: readonly StudioMainCompletedEntry[];
  /** Unfiltered Today + overdue work; future/due-soon work is not day progress. */
  remainingDayTasks: readonly Task[];
  projectsById: ReadonlyMap<string, Pick<Project, 'title'>>;
  nextReward?: Reward | null;
  pendingTaskId?: string | null;
  loggingTaskId?: string | null;
  deletingTaskId?: string | null;
  undoEventId?: string | null;
  selectedTaskId?: string | null;
  loading: boolean;
}

/** Preserve the main page's explicit display order, without duplicating surfaced work. */
export function uniqueStudioMainTasks(tasks: readonly Task[]): Task[] {
  return [...new Map(tasks.map((task) => [task.id, task])).values()];
}

/** Resolve the exact still-active ledger entry. Ambiguous/stale IDs are inert. */
export function resolveStudioUndoEntry<TToday extends StudioMainCompletedEntry, THistory extends StudioMainCompletedEntry>(
  taskId: string,
  eventId: string,
  today: readonly TToday[],
  history: readonly THistory[]
): { kind: 'today'; entry: TToday } | { kind: 'history'; entry: THistory } | null {
  if (!taskId || !eventId) return null;
  const todayMatches = today.filter((entry) => entry.task.id === taskId && entry.eventId === eventId);
  const historyMatches = history.filter((entry) => entry.task.id === taskId && entry.eventId === eventId);
  if (todayMatches.length + historyMatches.length !== 1) return null;
  return todayMatches.length ? { kind: 'today', entry: todayMatches[0] } : { kind: 'history', entry: historyMatches[0] };
}

const finite = (value: number) => Number.isFinite(value) ? value : 0;
const percent = (value: number) => Math.max(0, Math.min(100, finite(value)));

/** Only adapts presentation. Scheduling, search and ledger statistics stay in TodayPage. */
export function buildStudioMainBinding(input: StudioMainBindingInput): Retro3DTodayBinding {
  const busyId = input.pendingTaskId ?? input.loggingTaskId;
  const bindTask = (task: Task, completed = false, earnedXp?: number): Retro3DTaskBinding => {
    const checklist = Array.isArray(task.checklist) ? task.checklist : [];
    const progressPercent = checklist.length
      ? Math.round(checklist.filter((item) => item.done).length / checklist.length * 100)
      : task.progressEnabled ? Math.round(percent(task.progressValue ?? 0) / 5) * 5 : undefined;
    return {
      id: task.id,
      title: task.title,
      projectLabel: task.projectId ? input.projectsById.get(task.projectId)?.title : undefined,
      periodicityLabel: input.periodicityLabels[task.periodicity],
      xp: earnedXp === undefined ? xpForTask(task) : Math.max(0, finite(earnedXp)),
      progressPercent,
      completed,
      pending: task.id === input.pendingTaskId || task.id === input.loggingTaskId,
      // Main's completion pipeline is intentionally serial; do not advertise a
      // second completion action that its existing guard would reject.
      disabled: input.loading || Boolean(input.undoEventId) || task.id === input.deletingTaskId || Boolean(busyId && busyId !== task.id),
      rarity: task.rarity,
      bucket: task.bucket
    };
  };
  const bindCompleted = (entry: StudioMainCompletedEntry): Retro3DTaskBinding => ({
    ...bindTask(entry.task, true, entry.xpDelta),
    completionEventId: entry.eventId,
    completedAtLabel: entry.completedAtLabel,
    canUndo: Boolean(entry.eventId),
    undoPending: input.undoEventId ? input.undoEventId === entry.eventId : input.loggingTaskId === entry.task.id,
    disabled: input.loading || Boolean(input.undoEventId || busyId || input.deletingTaskId)
  });
  const reward = input.nextReward;
  const balance = finite(input.xpBalance);
  return {
    dateLabel: input.dateLabel,
    activeQueueLabel: input.queueLabels[input.activeQueue],
    nextCount: input.queueCounts.next,
    completedCount: input.completedTodayCount,
    totalCount: input.overview.progressTotalCount,
    progressPercent: input.overview.progressPercent,
    dailyXp: {
      earned: finite(input.dailyXp),
      available: uniqueStudioMainTasks(input.remainingDayTasks).reduce((sum, task) => sum + xpForTask(task), 0)
    },
    activeQueue: input.activeQueue,
    queueCounts: { ...input.queueCounts },
    tasks: uniqueStudioMainTasks(input.visibleTasks).map((task) => bindTask(task)),
    completedTasks: input.completedToday.map(bindCompleted),
    completedHistoryTasks: input.completedHistory?.map(bindCompleted) ?? [],
    reward: reward ? {
      id: reward.id,
      title: reward.name,
      balance,
      cost: reward.cost,
      progressPercent: reward.cost > 0 ? percent(balance / reward.cost * 100) : 100,
      available: balance >= reward.cost
    } : null,
    selectedTaskId: input.selectedTaskId
  };
}
