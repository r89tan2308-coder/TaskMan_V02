import {
  useEffect,
  lazy,
  Suspense,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import dayRing25 from '../assets/classic-today/day-ring-25.webp';
import dayRing50 from '../assets/classic-today/day-ring-50.webp';
import dayRing75 from '../assets/classic-today/day-ring-75.webp';
import { showAppAlert, showAppConfirm } from '../components/AppDialog';
import { TaskEditorModal } from '../components/TaskEditorModal';
import { QuickTask } from '../components/QuickTask';
import { TaskFocus } from '../components/TaskFocus';
import { useTaskFocus } from '../hooks/useTaskFocus';
import { TaskActionNotice, useTaskNotice } from '../components/TaskActionNotice';
import { TaskActionMenu } from '../components/TaskActionMenu';
import { TaskDetailsDialog } from '../components/TaskDetailsDialog';
import { DayPlanActions } from '../components/DayPlanActions';
import { useModalFocus } from '../components/useModalFocus';
import { canStudioTaskMenuSkip, runTaskMenuAction, type TaskMenuHandlers } from '../components/taskActionMenuModel';
import { buildTaskReorder, getTaskMoveTargets, getTaskSortValue, type TaskMoveTargets } from '../logic/taskReorder';
import { Project } from '../entities/project/types';
import {
  Task,
  Periodicity,
  Rarity,
  TaskChecklistItem,
  TaskBucket,
  AllowedWeekday
} from '../entities/task/types';
import {
  WEEKDAY_LABELS_SHORT,
  WEEKDAY_WEEKENDS,
  WEEKDAY_WORKDAYS,
  formatAllowedWeekdaysLabel,
  normalizeAllowedWeekdays
} from '../entities/task/weekdays';
import { Reward } from '../entities/reward/types';
import { deleteTask, listTasks, TaskConflictError, type TaskChanges, type TaskUndo, updateTaskFields } from '../services/tasksService';
import { listProjects } from '../services/projectsService';
import { logTaskEvent } from '../services/taskEventService';
import { computeXpBalance } from '../logic/ledger';
import { TaskListBatch } from '../components/TaskListBatch';
import { deleteEvent, listEvents } from '../db/repositories/ledgerRepo';
import { getAppMetaValue } from '../db/repositories/appMetaRepo';
import { useLocale, type AppLocale } from '../i18n/appLocale';
import { focusSearchResult, readLocation, type SearchTarget } from '../navigation';
import { buildDefaultCharacteristics, buildDefaultSegments, buildDefaultSkills } from './skillDefaults';
import { getLocalizedNoteDisplay } from './noteSeeds';
import { searchPreview } from './searchPreview';
import { db } from '../db';
import { DEFAULT_TASK_XP, xpForTask } from '../logic/xp';
import { computeTaskDailyStreak } from '../logic/streak';
import { enumerateDisplayGroups } from '../logic/taskDisplayOrder';
import { deriveTodayOverviewStats } from '../logic/todayOverviewStats';
import { getTaskQuotaProgress } from '../logic/taskQuota';
import { buildTodayHistory, type TaskCompletion } from '../logic/todayHistory';
import { useCurrentTime } from '../hooks/useCurrentTime';
import { useRewardStatuses } from '../hooks/useRewardStatuses';
import { nextRewardGoal } from '../logic/rewardAvailability';
import { readPinnedRewards } from '../services/rewardsService';
import {
  buildTaskStatusById,
  getCurrentPeriodDeadline,
  startOfLocalDay,
  isSameLocalDate,
  isTaskAllowedInTodayFlow,
  parseEventTimestamp,
  shouldSurfaceTaskInToday
} from '../logic/taskStatus';
import { LedgerEvent } from '../entities/ledger/types';
import { StreakState } from '../entities/streak/types';
import { emitElegantSound } from '../features/elegant/elegantSoundEvents';
import { emitPetEvent } from '../features/pet/petEvents';
import { Retro3DLazyBoundary } from '../features/retro3d/Retro3DLazyBoundary';
import { StudioStartupFallback } from '../features/retro3d/StudioStartupFallback';
import { useRetro3DCapabilities } from '../features/retro3d/capabilities';
import { useStudioView } from '../features/retro3d/StudioViewProvider';
import { buildStudioMainBinding, resolveStudioUndoEntry } from '../features/retro3d/studioMainBinding';
import type { Retro3DAction, Retro3DFallbackReason, Retro3DRoute } from '../features/retro3d/types';

// Keep Three/R3F out of the main Today bundle and unsupported-device fallback.
const StudioTodayCanvas = lazy(() => import('../features/retro3d/StudioTodayCanvas')
  .then((module) => ({ default: module.StudioTodayCanvas })));
const STUDIO_MAIN_MODEL_URL = `${import.meta.env.BASE_URL}studio3d/studio-kit.glb?v=studio-20260907-precision-v1`;
const STUDIO_MAIN_POSTER_URL = `${import.meta.env.BASE_URL}studio3d/studio-poster.webp?v=studio-20260907-softlight-v1`;
const STUDIO_MAIN_DECODERS = {
  meshopt: true,
  ktx2TranscoderPath: `${import.meta.env.BASE_URL}retro3d/basis/`
};

type TaskFilter = 'all' | Periodicity;
type TaskSort = 'manual' | 'rarity' | 'createdAt';
type TodayQueueTab = TaskBucket;
type SkillsStatsState = {
  characteristics?: Array<{ id?: string | null; name?: string | null; value?: number | null }>;
  skills?: Array<{ id?: string | null; name?: string | null; value?: number | null }>;
};
type SkillsNotesState = {
  characteristics?: Record<string, string>;
  skills?: Record<string, string>;
};
type BalanceWheelState = {
  segments?: Array<{ id?: string | null; name?: string | null; score?: number | null }>;
};
type AppSearchNoteEntry = {
  id: string;
  title: string;
  summary: string;
  body: string;
  rarity: Rarity;
};
type AppSearchNotesPayload = {
  notes?: AppSearchNoteEntry[];
};
type SkillSearchItem = {
  id: string;
  kind: 'segment' | 'characteristic' | 'skill';
  title: string;
  note: string;
  value?: number;
};

const RARITY_STYLES: Record<Rarity, { border: string; text: string; accent: string }> = {
  common: { border: 'border-l-slate-400', text: 'tm-rarity-text', accent: 'tm-rarity-common' },
  rare: { border: 'border-l-sky-500', text: 'tm-rarity-text', accent: 'tm-rarity-rare' },
  epic: { border: 'border-l-violet-500', text: 'tm-rarity-text', accent: 'tm-rarity-epic' },
  legendary: { border: 'border-l-amber-500', text: 'tm-rarity-text', accent: 'tm-rarity-legendary' }
};

const RARITY_SORT_ORDER: Record<Rarity, number> = {
  common: 0,
  rare: 1,
  epic: 2,
  legendary: 3
};

const TASK_FILTERS: TaskFilter[] = ['all', 'daily', 'weekly', 'monthly', 'yearly', 'one-time'];
const TASK_SORTS: Array<{ value: TaskSort; label: string }> = [
  { value: 'manual', label: 'Ручная' },
  { value: 'rarity', label: 'По редкости' },
  { value: 'createdAt', label: 'По времени создания' }
];
const TODAY_QUEUE_TABS: TodayQueueTab[] = ['today', 'inbox', 'next', 'backlog'];
const COMPLETION_FEEDBACK_TIMEOUT_MS = 8000;
const COMPLETION_FLOAT_FX_TIMEOUT_MS = 1500;
const QUEUE_LABELS: Record<TodayQueueTab, string> = {
  today: 'Today',
  inbox: 'Inbox',
  next: 'Next',
  backlog: 'Backlog'
};
type WindowScrollSnapshot = { left: number; top: number };

const captureWindowScroll = (): WindowScrollSnapshot | null => {
  if (typeof window === 'undefined') return null;
  return { left: window.scrollX, top: window.scrollY };
};

const restoreWindowScroll = (snapshot: WindowScrollSnapshot | null) => {
  if (!snapshot || typeof window === 'undefined' || typeof document === 'undefined') return;

  const restore = () => {
    const maxTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo(snapshot.left, Math.min(snapshot.top, maxTop));
  };

  window.requestAnimationFrame(() => {
    restore();
    window.requestAnimationFrame(restore);
  });
};

const blurActiveElement = () => {
  if (typeof document === 'undefined') return;
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) {
    activeElement.blur();
  }
};
const TODAY_COPY = {
  ru: {
    queueAria: 'Очереди задач',
    queueLabels: {
      today: 'Сегодня',
      inbox: 'Входящие',
      next: 'Далее',
      backlog: 'Запас'
    },
    queueSystemLabels: {
      inbox: 'Входящие',
      next: 'Далее',
      backlog: 'Запас'
    },
    sortLabels: {
      manual: 'Ручная',
      rarity: 'По редкости',
      createdAt: 'По времени создания'
    },
    periodicityLabels: {
      daily: 'Ежедневно',
      weekly: 'Раз в неделю',
      'one-time': 'Разово',
      monthly: 'Раз в месяц',
      yearly: 'Раз в год'
    },
    rarityLabels: {
      common: 'обычная',
      rare: 'редкая',
      epic: 'эпическая',
      legendary: 'легендарная'
    },
    valueLabel: 'Ценность',
    commentBadge: 'комм.',
    completionRewardLabel: (reward: string) => `🎁 После: ${reward}`,
    completionRewardTrace: (reward: string) => `🎁 ${reward}`,
    completionRewardUnlocked: (reward: string) => `Награда открыта: ${reward}`,
    overdueBadge: 'просрочена',
    month: 'месяц',
    week: 'неделя',
    hideDetails: 'Скрыть детали',
    showDetails: 'Показать детали',
    hideMove: 'Скрыть перенос',
    move: 'Перенести',
    focus: 'Режим фокуса',
    moveUp: 'Выше',
    moveDown: 'Ниже',
    dragDetailsHint: 'Перетащить для ручной сортировки или нажать для деталей',
    planningBadge: 'Планирование',
    remindPrefix: 'Напомнить',
    quota: 'Квота',
    complete: 'Сделать',
    more: 'Ещё',
    actionsFor: (title: string) => `Действия для ${title}`,
    completeAria: (title: string) => `Сделать: ${title}`,
    moreAria: (title: string) => `Ещё действия: ${title}`,
    logAtDate: 'Записать на дату',
    dateTime: 'Дата и время',
    cancel: 'Отмена',
    logSaving: 'Запись...',
    logAction: 'Записать',
    calendarAction: 'Календарь',
    calendarTitle: 'Добавить в календарь',
    downloadIcs: 'Скачать .ics',
    edit: 'Изменить',
    skip: 'Пропустить',
    delete: 'Удалить',
    deleting: 'Удаление...',
    newTaskTitle: 'Новая задача',
    editTaskTitle: 'Редактировать задачу',
    queue: 'Очередь',
    bucketActionLabels: {
      today: 'В Сегодня',
      inbox: 'Во Входящие',
      next: 'В Далее',
      backlog: 'В Запас'
    },
    comment: 'Комментарий',
    rewardNotSelected: 'Награда не выбрана',
    rewardsClaimed: 'Все награды получены',
    rewardsPaused: 'Награды на паузе',
    cooldownHint: 'В магазине видно, когда можно повторить покупку.',
    rewardRemaining: (xp: number) => `Осталось ${xp} XP`,
    rewardUnlocked: 'Награда уже открыта',
    rewardEmptyHint: 'Придумай награду в магазине. Например, перерыв за 5 XP.',
    openShop: 'Открыть магазин',
    firstTaskTitle: 'Что сделаешь сегодня?',
    firstTaskHint: `Добавь дело и отметь его выполненным. Получишь ${DEFAULT_TASK_XP} XP на награду в магазине.`,
    localDataHint: 'Задачи хранятся в этом браузере. Резервную копию можно создать в настройках.',
    currentXp: (xp: number) => `Сейчас у тебя ${xp} XP`,
    elegant: {
      todayTitle: 'Сегодня',
      dayPlan: 'План на день',
      completed: 'Выполнено',
      dayPercent: (percent: number) => `${percent}% дня`,
      dayProgressAria: (completed: number, total: number, percent: number, remaining: number, overdue: number) =>
        `Выполнено ${completed} из ${total}, ${percent}% дня. Осталось ${remaining}${overdue > 0 ? `, просрочено ${overdue}` : ''}.`,
      rewardKickerUnlocked: 'Награда открыта',
      rewardKickerNext: 'Следующая награда',
      rewardKickerEmpty: 'Зал наград',
      rewardStatusReady: 'Готово',
      rewardStatusProgress: (xp: number) => `${xp} XP до открытия`,
      rewardStatusLocked: (xp: number) => `Нужно ${xp} XP`,
      rewardStatusEmpty: 'Не выбрана',
      rewardActionClaim: 'Забрать награду',
      rewardActionOpen: 'Открыть награды',
      rewardActionSelect: 'Выбрать награду',
      rewardEmptyHint: 'Выбери небольшую награду, к которой приятно двигаться сегодня.',
      rewardUnlockedHint: 'Ты заработал её. Осталось только забрать.',
      rewardProgressHint: 'Каждая закрытая задача приближает момент награды.'
    },
    progress: 'Прогресс',
    skills: 'Навыки',
    skillSeparatorHint: 'Через запятую.',
    checklist: 'Чеклист',
    expandChecklist: 'Развернуть чеклист',
    collapseChecklist: 'Свернуть чеклист',
    noComment: 'Без комментариев',
    quotaReached: 'Квота закрыта',
    deadline: 'Дедлайн',
    reminder: 'Напоминание',
    relativeTime: {
      inMinutes: (minutes: number) => `Через ${minutes} мин`,
      inHours: (hours: number) => `Через ${hours} ч`,
      todayAt: (time: string) => `Сегодня в ${time}`,
      today: 'Сегодня',
      tomorrowAt: (time: string) => `Завтра в ${time}`,
      tomorrow: 'Завтра',
      overdueDays: (days: number) => `Просрочено на ${days} д.`,
      overdueHours: (hours: number) => `Просрочено на ${hours} ч.`,
      overdueLessThanHour: 'Просрочено меньше чем на час'
    },
    completedTodayTitle: (count: number) => `Сделано сегодня · ${count}`,
    completedTodayEarned: 'Уже заработанный прогресс за день',
    completedTodayEmpty: 'Закрытые задачи будут появляться здесь',
    completedEarlier: (count: number) => `Сделано ранее${count > 0 ? ` · ${count}` : ''}`,
    completedHistoryShown: (count: number) => `Показаны последние ${count} записей.`,
    noCompletedHistory: 'Ранних выполнений пока нет.',
    undo: 'Отменить',
    undoing: 'Отмена...',
    streakLabel: (current: number, best: number) =>
      best > current ? `Стрик ${current} · рекорд ${best}` : `Стрик ${current}`,
    completionFeedbackProject: 'Проект завершён',
    completionFeedbackTask: (title: string) => `Сделано: ${title}`,
    invalidEventDate: 'Укажите корректную дату и время события.',
    unableMarkMissed: 'Не удалось отметить задачу как пропущенную.',
    unableCompleteTask: 'Не удалось завершить задачу.',
    unableUndoTask: 'Не удалось отменить выполнение задачи.',
    removeHistoryConfirm: 'Убрать эту запись о выполнении из истории?',
    removeHistoryLabel: 'Убрать',
    unableRemoveHistory: 'Не удалось убрать запись из истории.',
    deleteConfirm: (title: string) => `Удалить задачу "${title}"?`,
    deleteConfirmLabel: 'Удалить',
    unableMoveTask: 'Не удалось перенести задачу.',
    failedDeleteTask: 'Не удалось удалить задачу.',
    taskConflict: 'Задача изменилась или была удалена. Проверьте обновлённый список.',
    failedUpdateProgress: 'Не удалось обновить прогресс.',
    failedUpdateChecklist: 'Не удалось обновить чеклист.',
    failedReorderTasks: 'Не удалось изменить порядок задач.',
    allFilter: 'Все',
    dayTitle: 'Как идёт день',
    done: 'Сделано',
    remaining: 'Осталось',
    overdue: 'Просрочено',
    dueSoon: 'Скоро',
    total: 'Всего',
    dayProgress: {
      start: 'Старт',
      aria: 'Прогресс дня',
      emptyPlan: 'План на день появится после добавления задач',
      progressLabel: (completed: number, total: number) => `${completed} из ${total}`,
      remaining: (remaining: number, overdue: number) =>
        `Осталось ${Math.max(remaining, 0)}${overdue > 0 ? ` · просрочено ${overdue}` : ''}`
    },
    filters: 'Фильтры',
    search: 'Поиск',
    searchPlaceholder: 'Найти везде',
    clearSearch: 'Очистить поиск',
    searchResultsTitle: 'Результаты поиска',
    tasksResultsTitle: 'Задачи',
    notesResultsTitle: 'Заметки',
    skillsResultsTitle: 'Навыки',
    searchResultKinds: {
      segment: 'Сфера',
      characteristic: 'Характеристика',
      skill: 'Навык'
    },
    sort: 'Сортировка',
    periodicity: 'Периодичность',
    addTask: '+ Задача',
    searchPill: (query: string) => `Поиск: ${query}`,
    filterPill: (label: string) => `Фильтр: ${label}`,
    reset: 'Сбросить',
    loading: 'Загрузка...',
    noCompletedByFilter: 'По текущему поиску или фильтрам в сделанных сегодня ничего не найдено.',
    noCompletedToday: 'Сегодня ещё нет закрытых задач.',
    noResultsTitle: 'Ничего не найдено',
    noResultsText: 'Попробуй изменить поиск или фильтры.',
    noAppResultsText: 'Ничего не найдено в задачах, заметках и навыках.',
    activeEmptyTitle: 'Активных задач на сегодня нет',
    activeEmptyText: 'Добавь задачу или выбери дело из очереди «Далее».',
    dueSoonTitle: 'Скоро дедлайн',
    todayTitle: 'Сегодня',
    todayDoneTitle: 'На сегодня всё',
    todayDoneText: 'Основной слой дня пуст. Возьми что-то из следующего слоя.',
    nextPreviewTitle: 'Далее',
    nextPreviewSubtitle: 'Ближайший резерв после очереди Далее',
    nextEmptyTitle: 'Следующий слой пуст',
    nextEmptyText: 'Задачи из очереди Далее появятся здесь.',
    openNext: 'Открыть Далее',
    queueDescriptions: {
      today: 'Главный слой дня.',
      inbox: 'Новые задачи и быстрый захват.',
      next: 'Ближайший слой после Сегодня.',
      backlog: 'Отложенные задачи вне главного потока.'
    },
    inboxEmptyTitle: 'Входящие пусты',
    inboxEmptyText: 'Новые задачи появятся здесь, пока ты их не разберёшь.',
    backlogEmptyTitle: 'Запас пуст',
    backlogEmptyText: 'Отложенных задач пока нет.',
    nextQueueEmptyText: 'Когда появятся задачи на потом, они окажутся здесь.'
  },
  en: {
    queueAria: 'Task queues',
    queueLabels: {
      today: 'Today',
      inbox: 'Inbox',
      next: 'Next',
      backlog: 'Backlog'
    },
    queueSystemLabels: {
      inbox: 'Inbox',
      next: 'Next',
      backlog: 'Backlog'
    },
    sortLabels: {
      manual: 'Manual',
      rarity: 'By rarity',
      createdAt: 'By creation time'
    },
    periodicityLabels: {
      daily: 'Daily',
      weekly: 'Weekly',
      'one-time': 'One-time',
      monthly: 'Monthly',
      yearly: 'Yearly'
    },
    rarityLabels: {
      common: 'common',
      rare: 'rare',
      epic: 'epic',
      legendary: 'legendary'
    },
    valueLabel: 'Value',
    commentBadge: 'note',
    completionRewardLabel: (reward: string) => `🎁 After: ${reward}`,
    completionRewardTrace: (reward: string) => `🎁 ${reward}`,
    completionRewardUnlocked: (reward: string) => `Reward unlocked: ${reward}`,
    overdueBadge: 'overdue',
    month: 'month',
    week: 'week',
    hideDetails: 'Hide details',
    showDetails: 'Show details',
    hideMove: 'Hide move',
    move: 'Move',
    focus: 'Focus mode',
    moveUp: 'Move up',
    moveDown: 'Move down',
    dragDetailsHint: 'Drag to reorder or click for details',
    planningBadge: 'Planning',
    remindPrefix: 'Remind',
    quota: 'Quota',
    complete: 'Done',
    more: 'More',
    actionsFor: (title: string) => `Actions for ${title}`,
    completeAria: (title: string) => `Done: ${title}`,
    moreAria: (title: string) => `More actions: ${title}`,
    logAtDate: 'Log at date',
    dateTime: 'Date and time',
    cancel: 'Cancel',
    logSaving: 'Logging...',
    logAction: 'Log',
    calendarAction: 'Calendar',
    calendarTitle: 'Add to Calendar',
    downloadIcs: 'Download .ics',
    edit: 'Edit',
    skip: 'Skip',
    delete: 'Delete',
    deleting: 'Deleting...',
    newTaskTitle: 'New task',
    editTaskTitle: 'Edit task',
    queue: 'Queue',
    bucketActionLabels: {
      today: 'To Today',
      inbox: 'To Inbox',
      next: 'To Next',
      backlog: 'To Backlog'
    },
    comment: 'Comment',
    rewardNotSelected: 'No reward selected',
    rewardsClaimed: 'All rewards claimed',
    rewardsPaused: 'Rewards on cooldown',
    cooldownHint: 'Check the shop to see when you can buy again.',
    rewardRemaining: (xp: number) => `${xp} XP left`,
    rewardUnlocked: 'Reward already unlocked',
    rewardEmptyHint: 'Create a reward in the shop, like a break for 5 XP.',
    openShop: 'Open shop',
    firstTaskTitle: 'What will you do today?',
    firstTaskHint: `Add one small task. Mark it done to earn ${DEFAULT_TASK_XP} XP and spend them on a reward you choose.`,
    localDataHint: 'Tasks are stored in this browser. You can make a backup in Settings.',
    currentXp: (xp: number) => `You have ${xp} XP now`,
    elegant: {
      todayTitle: 'Today',
      dayPlan: 'Day plan',
      completed: 'Completed',
      dayPercent: (percent: number) => `${percent}% of day`,
      dayProgressAria: (completed: number, total: number, percent: number, remaining: number, overdue: number) =>
        `${completed} of ${total} completed, ${percent}% of day. ${remaining} remaining${overdue > 0 ? `, ${overdue} overdue` : ''}.`,
      rewardKickerUnlocked: 'Reward unlocked',
      rewardKickerNext: 'Next reward',
      rewardKickerEmpty: 'Reward hall',
      rewardStatusReady: 'Ready',
      rewardStatusProgress: (xp: number) => `${xp} XP to unlock`,
      rewardStatusLocked: (xp: number) => `${xp} XP needed`,
      rewardStatusEmpty: 'Not selected',
      rewardActionClaim: 'Claim reward',
      rewardActionOpen: 'Open rewards',
      rewardActionSelect: 'Choose reward',
      rewardEmptyHint: 'Choose a small reward that feels good to work toward today.',
      rewardUnlockedHint: 'You earned it. All that remains is to claim it.',
      rewardProgressHint: 'Every completed task brings the reward closer.'
    },
    progress: 'Progress',
    skills: 'Skills',
    skillSeparatorHint: 'Separate with commas.',
    checklist: 'Checklist',
    expandChecklist: 'Expand checklist',
    collapseChecklist: 'Collapse checklist',
    noComment: 'No comment',
    quotaReached: 'Quota reached',
    deadline: 'Deadline',
    reminder: 'Reminder',
    relativeTime: {
      inMinutes: (minutes: number) => `In ${minutes} min`,
      inHours: (hours: number) => `In ${hours} h`,
      todayAt: (time: string) => `Today at ${time}`,
      today: 'Today',
      tomorrowAt: (time: string) => `Tomorrow at ${time}`,
      tomorrow: 'Tomorrow',
      overdueDays: (days: number) => `Overdue by ${days} d`,
      overdueHours: (hours: number) => `Overdue by ${hours} h`,
      overdueLessThanHour: 'Overdue by less than an hour'
    },
    completedTodayTitle: (count: number) => `Completed today · ${count}`,
    completedTodayEarned: 'Progress already earned today',
    completedTodayEmpty: 'Completed tasks will appear here',
    completedEarlier: (count: number) => `Completed earlier${count > 0 ? ` · ${count}` : ''}`,
    completedHistoryShown: (count: number) => `Showing the latest ${count} entries.`,
    noCompletedHistory: 'No earlier completions yet.',
    undo: 'Undo',
    undoing: 'Undoing...',
    streakLabel: (current: number, best: number) =>
      best > current ? `Streak ${current} · best ${best}` : `Streak ${current}`,
    completionFeedbackProject: 'Project completed',
    completionFeedbackTask: (title: string) => `Done: ${title}`,
    invalidEventDate: 'Enter a valid event date and time.',
    unableMarkMissed: 'Could not mark the task as missed.',
    unableCompleteTask: 'Could not complete the task.',
    unableUndoTask: 'Could not undo the task completion.',
    removeHistoryConfirm: 'Remove this completion entry from history?',
    removeHistoryLabel: 'Remove',
    unableRemoveHistory: 'Could not remove the history entry.',
    deleteConfirm: (title: string) => `Delete task "${title}"?`,
    deleteConfirmLabel: 'Delete',
    unableMoveTask: 'Could not move the task.',
    failedDeleteTask: 'Could not delete the task.',
    taskConflict: 'The task changed or was deleted. Check the refreshed list.',
    failedUpdateProgress: 'Could not update progress.',
    failedUpdateChecklist: 'Could not update the checklist.',
    failedReorderTasks: 'Could not reorder tasks.',
    allFilter: 'All',
    dayTitle: 'How the day is going',
    done: 'Done',
    remaining: 'Remaining',
    overdue: 'Overdue',
    dueSoon: 'Due soon',
    total: 'Total',
    dayProgress: {
      start: 'Start',
      aria: 'Day progress',
      emptyPlan: 'The day plan will appear after tasks are added',
      progressLabel: (completed: number, total: number) => `${completed} / ${total}`,
      remaining: (remaining: number, overdue: number) =>
        `Remaining ${Math.max(remaining, 0)}${overdue > 0 ? ` · overdue ${overdue}` : ''}`
    },
    filters: 'Filters',
    search: 'Search',
    searchPlaceholder: 'Search everywhere',
    clearSearch: 'Clear search',
    searchResultsTitle: 'Search results',
    tasksResultsTitle: 'Tasks',
    notesResultsTitle: 'Notes',
    skillsResultsTitle: 'Skills',
    searchResultKinds: {
      segment: 'Area',
      characteristic: 'Characteristic',
      skill: 'Skill'
    },
    sort: 'Sort',
    periodicity: 'Periodicity',
    addTask: '+ Add task',
    searchPill: (query: string) => `Search: ${query}`,
    filterPill: (label: string) => `Filter: ${label}`,
    reset: 'Reset',
    loading: 'Loading...',
    noCompletedByFilter: 'No completed tasks match the current search or filters.',
    noCompletedToday: 'No completed tasks today yet.',
    noResultsTitle: 'Nothing found',
    noResultsText: 'Try changing the search or filters.',
    noAppResultsText: 'Nothing found in tasks, notes, or skills.',
    activeEmptyTitle: 'No active tasks for today',
    activeEmptyText: 'Add a task or pick one from the Next queue.',
    dueSoonTitle: 'Due soon',
    todayTitle: 'Today',
    todayDoneTitle: 'All done for today',
    todayDoneText: 'The main day layer is empty. Pull something from the next layer.',
    nextPreviewTitle: 'Next',
    nextPreviewSubtitle: 'Nearest reserve after Today',
    nextEmptyTitle: 'Next layer is empty',
    nextEmptyText: 'Tasks from the Next queue will appear here.',
    openNext: 'Open Next',
    queueDescriptions: {
      today: 'The main day layer.',
      inbox: 'New tasks and quick capture.',
      next: 'The nearest layer after Today.',
      backlog: 'Deferred tasks outside the main flow.'
    },
    inboxEmptyTitle: 'Inbox is empty',
    inboxEmptyText: 'New tasks stay here until you sort them.',
    backlogEmptyTitle: 'Backlog is empty',
    backlogEmptyText: 'No deferred tasks yet.',
    nextQueueEmptyText: 'Tasks for later will appear here.'
  }
} satisfies Record<AppLocale, unknown>;
const weekdaySelectionsEqual = (
  left: readonly AllowedWeekday[] | undefined,
  right: readonly AllowedWeekday[]
) =>
  Boolean(
    left &&
      left.length === right.length &&
      right.every((weekday, index) => left[index] === weekday)
  );
const SKILLS_STATS_META_KEY = 'skillsStats';
const SKILLS_NOTES_META_KEY = 'skillsNotes';
const BALANCE_WHEEL_META_KEY = 'balanceWheel';
const NOTES_META_KEY = 'notes';
const MAX_TASK_TITLE_LENGTH = 120;
const PROGRESS_STEP = 5;
const DEBUG_COUNTS = false;

const getPortalThemeClassName = () => {
  if (typeof document === 'undefined') return '';
  const appRoot = document.querySelector('.tm-app');
  if (appRoot?.classList.contains('tm-theme-studio3d')) return 'tm-theme-studio3d';
  if (appRoot?.classList.contains('tm-theme-instrument')) return 'tm-theme-instrument';
  if (appRoot?.classList.contains('tm-theme-elegant')) return 'tm-theme-elegant';
  if (appRoot?.classList.contains('tm-theme-classic')) return 'tm-theme-classic';
  if (appRoot?.classList.contains('tm-theme-hud')) return 'tm-theme-hud';
  return appRoot?.classList.contains('tm-theme-handwritten') ? 'tm-theme-handwritten' : '';
};

const clampProgressValue = (value: number) => Math.min(100, Math.max(0, value));
const normalizeProgressValue = (value: number) => {
  if (!Number.isFinite(value)) return 0;
  const clamped = clampProgressValue(value);
  return Math.round(clamped / PROGRESS_STEP) * PROGRESS_STEP;
};

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));
const getRewardProgressPercent = (balance: number, cost: number) => {
  if (!Number.isFinite(cost) || cost <= 0) return 100;
  const raw = (balance / cost) * 100;
  return Math.round(clampPercent(raw));
};

const formatXpDelta = (value: number) => {
  const normalized = Number.isFinite(value) ? Math.trunc(value) : 0;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized} XP`;
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface TodayPageProps {
  onOpenRewards?: () => void;
  elegantProgressRingEnabled?: boolean;
  instrumentHorizontalLayout?: boolean;
  studio3dEnabled?: boolean;
  onStudioVisibilityChange?: (ready: boolean) => void;
  studioRealisticLighting?: boolean;
  studioCompletionLiquid?: boolean;
  onNavigate?: (route: Retro3DRoute) => void;
  onOpenResult: (result: SearchTarget) => void;
}

const pad2 = (value: number) => value.toString().padStart(2, '0');

const toIcsLocal = (date: Date) =>
  `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(
    date.getHours()
  )}${pad2(date.getMinutes())}00`;

const toLocalInputValue = (date: Date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;

const toIcsUtc = (date: Date) =>
  date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

const parseLocalDateTime = (input: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(input.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
};

const normalizeTaskDedupeKey = (task: Task) => {
  const createdAtTs = parseEventTimestamp(task.createdAt);
  const createdBucket = Number.isNaN(createdAtTs)
    ? task.createdAt ?? ''
    : new Date(createdAtTs).toISOString().slice(0, 19);
  const title = task.title.trim().toLowerCase();
  const comment = (task.comment ?? '').trim().toLowerCase();
  const xpOverride = xpForTask(task);
  return [
    createdBucket,
    title,
    task.periodicity,
    task.rarity,
    xpOverride,
    task.deadline ?? '',
    comment
  ].join('|');
};

const getDaysInMonth = (year: number, monthIndex: number) =>
  new Date(year, monthIndex + 1, 0).getDate();

const buildDateWithTime = (year: number, monthIndex: number, day: number, timeSource: Date) => {
  const clampedDay = Math.min(day, getDaysInMonth(year, monthIndex));
  return new Date(
    year,
    monthIndex,
    clampedDay,
    timeSource.getHours(),
    timeSource.getMinutes(),
    timeSource.getSeconds(),
    timeSource.getMilliseconds()
  );
};

const shiftRecurringDeadline = (task: Task, source: Date, step: number) => {
  if (task.periodicity === 'one-time' || step === 0) return new Date(source);

  if (task.periodicity === 'daily') {
    const candidate = new Date(source);
    candidate.setDate(candidate.getDate() + step);
    return candidate;
  }

  if (task.periodicity === 'weekly') {
    const candidate = new Date(source);
    candidate.setDate(candidate.getDate() + step * 7);
    return candidate;
  }

  if (task.periodicity === 'monthly') {
    return buildDateWithTime(
      source.getFullYear(),
      source.getMonth() + step,
      source.getDate(),
      source
    );
  }

  if (task.periodicity === 'yearly') {
    return buildDateWithTime(
      source.getFullYear() + step,
      source.getMonth(),
      source.getDate(),
      source
    );
  }

  return new Date(source);
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DUE_SOON_WINDOW_MS = 24 * HOUR_MS;

const getNextDeadlineDate = (task: Task, now = new Date()) => {
  const current = getCurrentPeriodDeadline(task, now);
  if (!current) return null;
  if (task.periodicity === 'one-time' || current.getTime() >= now.getTime()) {
    return current;
  }
  return shiftRecurringDeadline(task, current, 1);
};

const getDueSoonMeta = (
  deadline: Date | null,
  now = new Date(),
  relativeTime = TODAY_COPY.ru.relativeTime,
  locale: AppLocale = 'ru'
) => {
  if (!deadline) return null;
  const diffMs = deadline.getTime() - now.getTime();
  if (diffMs <= 0 || diffMs > DUE_SOON_WINDOW_MS) {
    return null;
  }

  if (diffMs <= HOUR_MS) {
    const minutes = Math.max(1, Math.ceil(diffMs / MINUTE_MS));
    return { label: relativeTime.inMinutes(minutes), urgency: 'critical' as const };
  }

  if (diffMs <= 6 * HOUR_MS) {
    const hours = Math.max(1, Math.ceil(diffMs / HOUR_MS));
    return { label: relativeTime.inHours(hours), urgency: 'urgent' as const };
  }

  if (isSameLocalDate(deadline, now)) {
    const timeLabel = formatTimeOfDay(deadline, locale);
    return { label: timeLabel ? relativeTime.todayAt(timeLabel) : relativeTime.today, urgency: 'soon' as const };
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameLocalDate(deadline, tomorrow)) {
    const timeLabel = formatTimeOfDay(deadline, locale);
    return { label: timeLabel ? relativeTime.tomorrowAt(timeLabel) : relativeTime.tomorrow, urgency: 'soon' as const };
  }

  const hours = Math.max(1, Math.ceil(diffMs / HOUR_MS));
  return { label: relativeTime.inHours(hours), urgency: 'soon' as const };
};

const shouldSurfaceTaskDueSoon = (task: Task, now = new Date()) => {
  if (!isTaskAllowedInTodayFlow(task, now)) return false;
  if (task.bucket === 'today' || shouldSurfaceTaskInToday(task, now)) return false;
  return Boolean(getDueSoonMeta(getNextDeadlineDate(task, now), now));
};

const getReminderDate = (deadline: Date | null, offsetMinutes?: number) => {
  if (!deadline) return null;
  if (typeof offsetMinutes !== 'number' || Number.isNaN(offsetMinutes)) return null;
  const totalMinutes = Math.max(0, Math.trunc(offsetMinutes));
  return new Date(deadline.getTime() - totalMinutes * 60000);
};

const getDateTimeLocale = (locale: AppLocale) => (locale === 'ru' ? 'ru-RU' : 'en-US');

const formatTodayHeroDate = (locale: AppLocale, date = new Date()) => {
  const value = date.toLocaleDateString(getDateTimeLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });
  return value.charAt(0).toLocaleUpperCase(getDateTimeLocale(locale)) + value.slice(1);
};

const dateLabelFormatter = (locale: AppLocale, withDay: boolean) =>
  new Intl.DateTimeFormat(getDateTimeLocale(locale), {
    day: withDay ? '2-digit' : undefined,
    month: withDay ? 'short' : undefined,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

const formatDeadline = (value?: string | Date | null, locale: AppLocale = 'ru') => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return dateLabelFormatter(locale, true).format(date);
};

const formatOverdueLabel = (
  deadline: Date | null,
  now = new Date(),
  relativeTime = TODAY_COPY.ru.relativeTime
) => {
  if (!deadline) return null;
  const diffMs = now.getTime() - deadline.getTime();
  if (diffMs <= 0) return null;
  const hours = Math.floor(diffMs / 3600000);
  const days = Math.floor(diffMs / 86400000);
  if (days >= 1) return relativeTime.overdueDays(days);
  if (hours >= 1) return relativeTime.overdueHours(hours);
  return relativeTime.overdueLessThanHour;
};

function TaskProgressBar({ value, muted }: { value: number; muted?: boolean }) {
  const normalizedValue = normalizeProgressValue(value);
  return (
    <div
      className={`tm-progress tm-progress-sm w-full ${muted ? 'tm-progress-muted' : ''}`}
      role="progressbar"
      aria-valuenow={normalizedValue}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${normalizedValue}%`}
    >
      <div className="tm-progress-fill" style={{ width: `${normalizedValue}%` }} />
      <span className="tm-progress-value">{normalizedValue}%</span>
    </div>
  );
}

function ChecklistProgressBar({ value, muted }: { value: number; muted?: boolean }) {
  const percent = clampPercent(value);
  const roundedPercent = Math.round(percent);
  return (
    <div
      className={`tm-progress tm-progress-sm w-full ${muted ? 'tm-progress-muted' : 'tm-progress-success'}`}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${roundedPercent}%`}
    >
      <div className="tm-progress-fill" style={{ width: `${percent}%` }} />
      <span className="tm-progress-value">{roundedPercent}%</span>
    </div>
  );
}

function RewardProgressBar({ value }: { value: number }) {
  const normalizedValue = clampPercent(value);
  return (
    <div
      className="tm-progress tm-progress-reward w-full"
      role="progressbar"
      aria-valuenow={normalizedValue}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${Math.round(normalizedValue)}%`}
    >
      <div className="tm-progress-fill" style={{ width: `${normalizedValue}%` }} />
      <span className="tm-progress-value">{Math.round(normalizedValue)}%</span>
    </div>
  );
}

function TodayDayProgressBar({
  completed,
  total,
  remaining,
  overdue,
  labels
}: {
  completed: number;
  total: number;
  remaining: number;
  overdue: number;
  labels: (typeof TODAY_COPY)[AppLocale]['dayProgress'];
}) {
  const progressPercent = total > 0 ? clampPercent((completed / total) * 100) : 0;
  const progressLabel = total > 0 ? labels.progressLabel(completed, total) : labels.start;
  const progressCaption =
    total > 0
      ? labels.remaining(remaining, overdue)
      : labels.emptyPlan;

  return (
    <div
      className={`tm-today-day-progress ${
        total > 0 && completed >= total ? 'tm-today-day-progress-complete' : ''
      } ${overdue > 0 ? 'tm-today-day-progress-has-overdue' : ''}`}
    >
      <div
        className="tm-progress tm-progress-lg tm-progress-day w-full"
        role="progressbar"
        aria-label={labels.aria}
        aria-valuenow={Math.round(progressPercent)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={progressLabel}
      >
        <div className="tm-progress-fill" style={{ width: `${progressPercent}%` }} />
        <span className="tm-progress-value">{progressLabel}</span>
      </div>
      <p className="tm-today-day-progress-caption">{progressCaption}</p>
    </div>
  );
}

function TaskProgressControls({
  value,
  onChange,
  disabled,
  showLabel = true
}: {
  value: number;
  onChange: (value: number) => void;
  disabled: boolean;
  showLabel?: boolean;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const handleRangeChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(normalizeProgressValue(Number(event.target.value)));
  };
  const handleNumberChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = Number(event.target.value);
    onChange(normalizeProgressValue(next));
  };

  return (
    <div className="space-y-2">
      {showLabel ? <p className="tm-task-details-title">{copy.progress}</p> : null}
      <div className="space-y-2">
        <input
          type="range"
          min={0}
          max={100}
          step={PROGRESS_STEP}
          value={value}
          onChange={handleRangeChange}
          className="tm-range"
          aria-label={copy.progress}
          disabled={disabled}
        />
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={100}
            step={PROGRESS_STEP}
            value={value}
            onChange={handleNumberChange}
            className="tm-input w-24 text-sm"
            aria-label={`${copy.progress} (%)`}
            disabled={disabled}
          />
          <span className="text-xs">%</span>
        </div>
      </div>
    </div>
  );
}

const getTaskValue = (task: Task) => xpForTask(task);

const getTaskValueToneClass = (taskValue: number) => {
  const normalized = Math.max(1, Math.min(10, Math.round(taskValue)));
  if (normalized >= 9) return 'tm-task-value-legendary';
  if (normalized >= 7) return 'tm-task-value-epic';
  if (normalized >= 4) return 'tm-task-value-rare';
  return 'tm-task-value-common';
};

const getCompletionRewardText = (task: Task) => task.completionReward?.trim() ?? '';

const escapeIcsText = (value: string) =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');

const toSafeFileName = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return 'task';
  const safe = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return safe || 'task';
};

const getChecklistProgressPercent = (checklist?: TaskChecklistItem[]) => {
  if (!Array.isArray(checklist) || checklist.length === 0) return 0;
  const doneCount = checklist.filter((item) => item.done).length;
  return Math.round(clampPercent((doneCount / checklist.length) * 100));
};

const buildSkillOptions = (locale: AppLocale, stats?: SkillsStatsState) => {
  const names: string[] = [];
  const seen = new Set<string>();
  const addName = (value?: string | null) => {
    if (!value) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(trimmed);
  };
  stats?.characteristics?.forEach((item) => addName(item?.name ?? ''));
  stats?.skills?.forEach((item) => addName(item?.name ?? ''));
  if (names.length === 0) {
    buildDefaultCharacteristics(locale).forEach(item => addName(item.name));
    buildDefaultSkills(locale).forEach(item => addName(item.name));
  }
  return names;
};

const normalizeSearchString = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

const normalizeSearchNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const normalizeNoteRarity = (value: unknown): Rarity => {
  if (value === 'rare' || value === 'epic' || value === 'legendary') return value;
  return 'common';
};

const normalizeAppSearchNotes = (value?: AppSearchNotesPayload | AppSearchNoteEntry[]) => {
  const list = Array.isArray(value) ? value : value?.notes;
  if (!Array.isArray(list)) return [];

  return list
    .map((note, index) => {
      const title = normalizeSearchString(note?.title);
      const summary = normalizeSearchString(note?.summary);
      const body = normalizeSearchString(note?.body);
      return {
        id: normalizeSearchString(note?.id) || `note-${index}`,
        title,
        summary,
        body,
        rarity: normalizeNoteRarity(note?.rarity)
      };
    })
    .filter((note) => note.title || note.summary || note.body);
};

const buildSkillSearchItems = (
  locale: AppLocale,
  stats?: SkillsStatsState,
  notes?: SkillsNotesState,
  wheel?: BalanceWheelState
) => {
  const items: SkillSearchItem[] = [];
  const seen = new Set<string>();
  const addItem = (
    kind: SkillSearchItem['kind'],
    id: string,
    title: string,
    note = '',
    value?: number
  ) => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    const key = `${kind}:${id || normalizedTitle.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ id: id || key, kind, title: normalizedTitle, note: note.trim(), value });
  };

  const segments = wheel?.segments?.length ? wheel.segments : buildDefaultSegments(locale);
  const characteristics = stats?.characteristics?.length ? stats.characteristics : buildDefaultCharacteristics(locale);
  const skills = stats?.skills?.length ? stats.skills : buildDefaultSkills(locale);
  segments.forEach((segment, index) => {
    addItem(
      'segment',
      normalizeSearchString(segment?.id) || `segment-${index}`,
      normalizeSearchString(segment?.name),
      '',
      normalizeSearchNumber(segment?.score)
    );
  });

  characteristics.forEach((characteristic, index) => {
    const id = normalizeSearchString(characteristic?.id) || `characteristic-${index}`;
    addItem(
      'characteristic',
      id,
      normalizeSearchString(characteristic?.name),
      notes?.characteristics?.[id] ?? '',
      normalizeSearchNumber(characteristic?.value)
    );
  });

  skills.forEach((skill, index) => {
    const id = normalizeSearchString(skill?.id) || `skill-${index}`;
    addItem(
      'skill',
      id,
      normalizeSearchString(skill?.name),
      notes?.skills?.[id] ?? '',
      normalizeSearchNumber(skill?.value)
    );
  });

  return items;
};

const splitSkillTagsInput = (value: string) => {
  const parts = value.split(',');
  const currentRaw = parts[parts.length - 1] ?? '';
  const prefixTokens = parts
    .slice(0, -1)
    .map((part) => part.trim())
    .filter(Boolean);
  return { current: currentRaw.trim(), prefixTokens };
};

function SkillTagsInput({
  value,
  onChange,
  suggestions,
  disabled,
  placeholder
}: {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  disabled?: boolean;
  placeholder?: string;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const [focused, setFocused] = useState(false);
  const { current, prefixTokens } = useMemo(() => splitSkillTagsInput(value), [value]);
  const existing = useMemo(
    () => new Set(prefixTokens.map((token) => token.toLowerCase())),
    [prefixTokens]
  );
  const filteredSuggestions = useMemo(() => {
    const query = current.toLowerCase();
    if (!query) return [];
    return suggestions
      .map((item) => item.trim())
      .filter(Boolean)
      .filter((item) => {
        const key = item.toLowerCase();
        return !existing.has(key) && key.startsWith(query) && key !== query;
      })
      .slice(0, 6);
  }, [current, existing, suggestions]);

  const applySuggestion = (suggestion: string) => {
    const trimmed = suggestion.trim();
    if (!trimmed) return;
    const nextTokens = [...prefixTokens, trimmed];
    onChange(`${nextTokens.join(', ')}, `);
  };

  return (
    <div className="space-y-2">
      <label className="block text-sm tm-label mb-1">{copy.skills}</label>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(event) => {
          if (event.key === 'Tab' && filteredSuggestions.length > 0) {
            event.preventDefault();
            applySuggestion(filteredSuggestions[0]);
          }
        }}
        className="tm-input"
        placeholder={placeholder}
        disabled={disabled}
      />
      {focused && filteredSuggestions.length > 0 ? (
        <div
          className="tm-panel-soft p-2 space-y-1"
          onMouseDown={(event) => event.preventDefault()}
        >
          {filteredSuggestions.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => applySuggestion(item)}
              className="tm-button tm-button-ghost tm-button-sm w-full text-left"
            >
              {item}
            </button>
          ))}
        </div>
      ) : null}
      <p className="text-xs text-amber-200/70">{copy.skillSeparatorHint}</p>
    </div>
  );
}

function AddTaskModal({
  open,
  defaultBucket,
  onClose,
  onCreated,
  skillOptions,
  projects
}: {
  open: boolean;
  onClose: () => void;
  defaultBucket: TaskBucket;
  onCreated: (undo?: TaskUndo) => Promise<void>;
  skillOptions: string[];
  projects: Project[];
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  return (
    <TaskEditorModal
      open={open}
      mode="create"
      onClose={onClose}
      onSaved={onCreated}
      projects={projects}
      skillOptions={skillOptions}
      modalTitle={copy.newTaskTitle}
      defaultBucket={defaultBucket}
    />
  );
}

function CalendarModal({
  open,
  task,
  value,
  onChange,
  onCancel,
  onConfirm
}: {
  open: boolean;
  task: Task | null;
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const titleId = useId();
  const dateInputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, open && Boolean(task), onCancel);

  if (!open || !task) return null;

  return (
    <div className="tm-modal-overlay fixed inset-0 bg-black/70 flex items-start sm:items-center justify-center px-4 py-6 overflow-y-auto">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md tm-panel p-6 shadow-xl max-h-[85vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="text-xl font-semibold tm-title mb-2">{copy.calendarTitle}</h2>
        <p className="text-sm text-amber-200/80 mb-4">{task.title}</p>
        <div className="space-y-4">
          <div>
            <label htmlFor={dateInputId} className="block text-sm tm-label mb-1">{copy.dateTime}</label>
            <input
              id={dateInputId}
              type="datetime-local"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              className="tm-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              data-modal-initial-focus
              className="tm-button tm-button-ghost"
            >
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="tm-button tm-button-gold"
            >
              {copy.downloadIcs}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LogDateModal({
  open,
  task,
  value,
  busy,
  onChange,
  onCancel,
  onConfirm
}: {
  open: boolean;
  task: Task | null;
  value: string;
  busy: boolean;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const titleId = useId();
  const dateInputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, open && Boolean(task), () => { if (!busy) onCancel(); });

  if (!open || !task) return null;

  return (
    <div className="tm-modal-overlay fixed inset-0 bg-black/70 flex items-start sm:items-center justify-center px-4 py-6 overflow-y-auto">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md tm-panel p-6 shadow-xl max-h-[85vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="text-xl font-semibold tm-title mb-2">{copy.logAtDate}</h2>
        <p className="text-sm text-amber-200/80 mb-4">{task.title}</p>
        <div className="space-y-4">
          <div>
            <label htmlFor={dateInputId} className="block text-sm tm-label mb-1">{copy.dateTime}</label>
            <input
              id={dateInputId}
              type="datetime-local"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              className="tm-input"
              disabled={busy}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              data-modal-initial-focus
              className="tm-button tm-button-ghost"
              disabled={busy}
            >
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="tm-button tm-button-gold"
              disabled={busy}
            >
              {busy ? copy.logSaving : copy.logAction}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EditTaskModal({
  open,
  task,
  onClose,
  onSaved,
  skillOptions,
  projects
}: {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onSaved: (undo?: TaskUndo) => Promise<void>;
  skillOptions: string[];
  projects: Project[];
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  return (
    <TaskEditorModal
      open={open}
      mode="edit"
      task={task}
      onClose={onClose}
      onSaved={onSaved}
      projects={projects}
      skillOptions={skillOptions}
      modalTitle={copy.editTaskTitle}
      defaultBucket="today"
    />
  );
}

function TaskCard({
  task,
  onLog,
  onAddToCalendar,
  onEdit,
  onDelete,
  quotaStatus,
  onProgressChange,
  onChecklistItemToggle,
  onToggle,
  expanded,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  dragEnabled,
  dragging,
  dragOver,
  busy,
  deleting
}: {
  task: Task;
  onLog: (task: Task, missed: boolean) => Promise<void>;
  onAddToCalendar: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  quotaStatus?: {
    done: number;
    count: number;
    percent: number;
    reached: boolean;
    per: 'week' | 'month';
  };
  onProgressChange: (task: Task, value: number) => void;
  onChecklistItemToggle: (task: Task, itemId: string) => void;
  onToggle: (taskId: string) => void;
  expanded: boolean;
  onDragStart: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDrop: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragEnd: () => void;
  dragEnabled: boolean;
  dragging: boolean;
  dragOver: boolean;
  busy: boolean;
  deleting: boolean;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const rarityStyle = RARITY_STYLES[task.rarity] ?? RARITY_STYLES.common;
  const taskValue = getTaskValue(task);
  const deadlineDate = getNextDeadlineDate(task);
  const deadlineLabel = formatDeadline(deadlineDate, locale);
  const reminderDate = getReminderDate(deadlineDate, task.reminder?.offsetMinutes);
  const reminderLabel = formatDeadline(reminderDate, locale);
  const commentValue = task.comment?.trim();
  const commentText = commentValue ? commentValue : copy.noComment;
  const hasComment = Boolean(commentValue);
  const completionReward = getCompletionRewardText(task);
  const isArchived = Boolean(task.archived);
  const progressEnabled = Boolean(task.progressEnabled);
  const progressValue = normalizeProgressValue(task.progressValue ?? 0);
  const skillTags = Array.isArray(task.skillTags)
    ? task.skillTags.map((tag) => tag.trim()).filter(Boolean)
    : [];
  const checklistItems = useMemo(() => {
    if (!Array.isArray(task.checklist)) return [];
    return [...task.checklist].sort((a, b) => a.order - b.order);
  }, [task.checklist]);
  const hasChecklist = checklistItems.length > 0;
  const checklistProgress = getChecklistProgressPercent(checklistItems);
  const quotaReached = Boolean(quotaStatus?.reached);
  const quotaPeriodLabel = quotaStatus?.per === 'month' ? copy.month : copy.week;
  const showDetails = !hasChecklist || expanded;
  const taskValueToneClass = getTaskValueToneClass(taskValue);
  const titleClassName = `tm-task-title tm-task-title-rarity ${taskValueToneClass} ${
    expanded ? 'whitespace-normal break-words' : 'whitespace-normal break-words sm:truncate'
  }`;
  const handleToggle = () => {
    if (dragging) return;
    onToggle(task.id);
  };

  return (
    <div
      className={`tm-card ${rarityStyle.accent} border-l-4 ${rarityStyle.border} px-3 py-2 sm:px-4 sm:py-3 flex flex-col gap-3 ${
        dragging ? 'tm-dragging' : ''
      } ${dragOver ? 'tm-drag-over' : ''}`}
      onDragOver={(event) => onDragOver(event, task.id)}
      onDrop={(event) => onDrop(event, task.id)}
    >
      <div className="flex items-start gap-3">
        <div
          className={`tm-drag-handle min-w-0 ${dragEnabled && !busy ? '' : 'tm-drag-disabled'}`}
          draggable={dragEnabled && !busy}
          onDragStart={(event) => onDragStart(event, task.id)}
          onDragEnd={onDragEnd}
          onClick={handleToggle}
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              handleToggle();
            }
          }}
          title={copy.dragDetailsHint}
        >
        <div className="flex items-center gap-2">
          {hasChecklist ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                handleToggle();
              }}
              className="tm-button tm-button-ghost tm-button-sm px-2"
              aria-label={expanded ? copy.collapseChecklist : copy.expandChecklist}
              disabled={busy}
            >
              {expanded ? 'v' : '>'}
            </button>
          ) : null}
          <p className={`${titleClassName} flex-1`}>{task.title}</p>
        </div>
        {hasChecklist ? (
          <div className="mt-1">
            <ChecklistProgressBar value={checklistProgress} />
          </div>
        ) : progressEnabled ? (
          <div className="mt-1">
            <TaskProgressBar value={progressValue} />
          </div>
        ) : null}
        {showDetails ? (
          <>
          <p className="text-sm text-amber-200/80 flex flex-wrap items-center gap-2">
          <span>
            {copy.periodicityLabels[task.periodicity]} ·{' '}
            <span className={rarityStyle.text}>{copy.rarityLabels[task.rarity]}</span> · {copy.valueLabel} {taskValue}
          </span>
          {hasComment ? (
            <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{copy.commentBadge}</span>
          ) : null}
        </p>
        {completionReward ? (
          <p className="tm-task-completion-reward">
            {copy.completionRewardLabel(completionReward)}
          </p>
        ) : null}
        {skillTags.length ? (
          <div className="tm-task-tags">
            {skillTags.map((tag, index) => (
              <span key={`${task.id}-tag-${index}`} className="tm-task-tag tm-chip tm-chip-muted tm-chip-sm">
                {tag}
              </span>
            ))}
          </div>
        ) : null}
        {quotaStatus ? (
          <div className="space-y-1">
            <p className="text-xs text-amber-200/70">
              {copy.quota}: {quotaStatus.done} / {quotaStatus.count} · {quotaPeriodLabel}
            </p>
            <ChecklistProgressBar value={quotaStatus.percent} />
            {quotaReached ? (
              <p className="text-xs text-amber-200/70">{copy.quotaReached}</p>
            ) : null}
          </div>
        ) : null}
        {deadlineLabel || reminderLabel ? (
          <p className="text-sm text-amber-200/70 flex flex-wrap gap-3">
            {deadlineLabel ? (
              <span className="inline-flex items-center gap-1">
                <span role="img" aria-label={copy.deadline}>⏰</span>
                {deadlineLabel}
              </span>
            ) : null}
            {reminderLabel ? (
              <span className="inline-flex items-center gap-1">
                <span role="img" aria-label={copy.reminder}>🔔</span>
                {reminderLabel}
              </span>
            ) : null}
          </p>
        ) : null}
          </>
        ) : null}
      </div>
      <div className="flex flex-col items-center gap-2 ml-auto self-center shrink-0">
        <button
          onClick={() => onLog(task, false)}
          disabled={busy || quotaReached}
          className="tm-button tm-button-primary text-emerald-200"
        >
          ✓
        </button>
        <button
          onClick={() => onLog(task, true)}
          disabled={busy}
          className="tm-button tm-button-danger text-rose-200"
        >
          ✕
        </button>
      </div>
      </div>
      {expanded ? (
        <div className="tm-task-details space-y-3">
          {hasChecklist ? (
            <div className="space-y-2">
              <p className="tm-task-details-title">{copy.checklist}</p>
              <div className="space-y-2">
                {checklistItems.map((item) => (
                  <label key={item.id} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => onChecklistItemToggle(task, item.id)}
                      className="mt-1 h-4 w-4 accent-amber-500"
                      disabled={busy}
                    />
                    <span
                      className={`tm-task-checklist-item ${
                        item.done ? 'tm-task-checklist-item-done line-through text-amber-200/60' : ''
                      }`}
                    >
                      {item.text}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {progressEnabled ? (
            <TaskProgressControls
              value={progressValue}
              onChange={(value) => onProgressChange(task, value)}
              disabled={busy}
            />
          ) : null}
          <div className={hasComment ? 'tm-task-comment-panel' : undefined}>
            <p className="tm-task-details-title">{copy.comment}</p>
            <p className="tm-task-details-text whitespace-pre-wrap">{commentText}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onAddToCalendar(task)}
              disabled={busy}
              className="tm-button tm-button-steel tm-button-sm"
            >
              {copy.calendarAction}
            </button>
            <button
              onClick={() => onEdit(task)}
              disabled={busy}
              className="tm-button tm-button-ghost tm-button-sm"
            >
              {copy.edit}
            </button>
            <button
              onClick={() => onDelete(task)}
              disabled={busy}
              className="tm-button tm-button-danger tm-button-sm"
            >
              {deleting ? copy.deleting : copy.delete}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OverdueTaskCard({
  task,
  onLog,
  onEdit,
  onDelete,
  onProgressChange,
  onChecklistItemToggle,
  onToggle,
  expanded,
  busy,
  deleting
}: {
  task: Task;
  onLog: (task: Task, missed: boolean) => Promise<void>;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onProgressChange: (task: Task, value: number) => void;
  onChecklistItemToggle: (task: Task, itemId: string) => void;
  onToggle: (taskId: string) => void;
  expanded: boolean;
  busy: boolean;
  deleting: boolean;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const rarityStyle = RARITY_STYLES[task.rarity] ?? RARITY_STYLES.common;
  const taskValue = getTaskValue(task);
  const taskValueToneClass = getTaskValueToneClass(taskValue);
  const deadlineDate = getCurrentPeriodDeadline(task);
  const deadlineLabel = formatDeadline(deadlineDate, locale);
  const reminderDate = getReminderDate(deadlineDate, task.reminder?.offsetMinutes);
  const reminderLabel = formatDeadline(reminderDate, locale);
  const overdueLabel = formatOverdueLabel(deadlineDate, new Date(), copy.relativeTime);
  const commentValue = task.comment?.trim();
  const commentText = commentValue ? commentValue : copy.noComment;
  const hasComment = Boolean(commentValue);
  const completionReward = getCompletionRewardText(task);
  const progressEnabled = Boolean(task.progressEnabled);
  const progressValue = normalizeProgressValue(task.progressValue ?? 0);
  const skillTags = Array.isArray(task.skillTags)
    ? task.skillTags.map((tag) => tag.trim()).filter(Boolean)
    : [];
  const checklistItems = useMemo(() => {
    if (!Array.isArray(task.checklist)) return [];
    return [...task.checklist].sort((a, b) => a.order - b.order);
  }, [task.checklist]);
  const hasChecklist = checklistItems.length > 0;
  const checklistProgress = getChecklistProgressPercent(checklistItems);
  const showDetails = !hasChecklist || expanded;
  const handleToggle = () => onToggle(task.id);

  return (
    <div
      className={`tm-card ring-1 ring-rose-500/40 ${rarityStyle.accent} border-l-4 ${rarityStyle.border} px-3 py-2 sm:px-4 sm:py-3 flex flex-col gap-3`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          onClick={handleToggle}
          role="button"
          tabIndex={0}
          aria-expanded={expanded}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              handleToggle();
            }
          }}
          className="min-w-0 cursor-pointer"
        >
          <div className="flex items-center gap-2">
            {hasChecklist ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  handleToggle();
                }}
                className="tm-button tm-button-ghost tm-button-sm px-2"
                aria-label={expanded ? copy.collapseChecklist : copy.expandChecklist}
                disabled={busy}
              >
                {expanded ? 'v' : '>'}
              </button>
            ) : null}
          <p className={`tm-task-title tm-task-title-rarity ${taskValueToneClass} flex-1`}>
            {task.title}
          </p>
          </div>
          {hasChecklist ? (
            <div className="mt-1">
              <ChecklistProgressBar value={checklistProgress} />
            </div>
          ) : progressEnabled ? (
            <div className="mt-1">
              <TaskProgressBar value={progressValue} />
            </div>
          ) : null}
          {showDetails ? (
            <>
              <p className="text-sm text-amber-200/80 flex flex-wrap items-center gap-2">
                <span>
                  {copy.periodicityLabels[task.periodicity]} ·{' '}
                  <span className={rarityStyle.text}>{copy.rarityLabels[task.rarity]}</span> · {copy.valueLabel} {taskValue}
                </span>
                {hasComment ? (
                  <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{copy.commentBadge}</span>
                ) : null}
                <span className="tm-badge tm-badge-danger tm-chip tm-chip-danger">{copy.overdueBadge}</span>
              </p>
              {completionReward ? (
                <p className="tm-task-completion-reward">
                  {copy.completionRewardLabel(completionReward)}
                </p>
              ) : null}
              {overdueLabel ? <p className="text-xs text-rose-200">{overdueLabel}</p> : null}
              {skillTags.length ? (
                <div className="tm-task-tags">
                  {skillTags.map((tag, index) => (
                    <span key={`${task.id}-tag-${index}`} className="tm-task-tag tm-chip tm-chip-muted tm-chip-sm">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              {deadlineLabel || reminderLabel ? (
                <p className="text-sm text-amber-200/70 flex flex-wrap gap-3">
                  {deadlineLabel ? (
                    <span className="inline-flex items-center gap-1">
                      <span role="img" aria-label={copy.deadline}>⏰</span>
                      {deadlineLabel}
                    </span>
                  ) : null}
                  {reminderLabel ? (
                    <span className="inline-flex items-center gap-1">
                      <span role="img" aria-label={copy.reminder}>🔔</span>
                      {reminderLabel}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <button
            onClick={() => onLog(task, false)}
            className="tm-button tm-button-primary tm-button-sm"
            disabled={busy}
          >
            {copy.complete}
          </button>
          <button
            onClick={() => onLog(task, true)}
            className="tm-button tm-button-danger tm-button-sm"
            disabled={busy}
          >
            {copy.skip}
          </button>
          <button
            onClick={() => onEdit(task)}
            className="tm-button tm-button-ghost tm-button-sm"
            disabled={busy}
          >
            {copy.move}
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="tm-task-details space-y-3">
          {hasChecklist ? (
            <div className="space-y-2">
              <p className="tm-task-details-title">{copy.checklist}</p>
              <div className="space-y-2">
                {checklistItems.map((item) => (
                  <label key={item.id} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => onChecklistItemToggle(task, item.id)}
                      className="mt-1 h-4 w-4 accent-amber-500"
                      disabled={busy}
                    />
                    <span
                      className={`tm-task-checklist-item ${
                        item.done ? 'tm-task-checklist-item-done line-through text-amber-200/60' : ''
                      }`}
                    >
                      {item.text}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {progressEnabled ? (
            <TaskProgressControls
              value={progressValue}
              onChange={(value) => onProgressChange(task, value)}
              disabled={busy}
            />
          ) : null}
          <div className={hasComment ? 'tm-task-comment-panel' : undefined}>
            <p className="tm-task-details-title">{copy.comment}</p>
            <p className="tm-task-details-text whitespace-pre-wrap">{commentText}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onEdit(task)}
              className="tm-button tm-button-ghost tm-button-sm"
              disabled={busy}
            >
              {copy.edit}
            </button>
            <button
              onClick={() => onDelete(task)}
              className="tm-button tm-button-danger tm-button-sm"
              disabled={busy}
            >
              {deleting ? copy.deleting : copy.delete}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TaskEmptyState({
  title,
  text
}: {
  title: string;
  text: string;
}) {
  return (
    <div className="tm-card px-4 py-4 space-y-1">
      <p className="tm-task-title tm-task-value-common text-base">{title}</p>
      <p className="text-sm text-amber-200/70">{text}</p>
    </div>
  );
}

function QueueSection({
  title,
  count,
  children,
  toneClassName = 'tm-title'
}: {
  title: string;
  count: number;
  children: ReactNode;
  toneClassName?: string;
}) {
  return (
    <section className="space-y-3">
      <div className="tm-queue-section-header flex items-center gap-3">
        <h3 className={`text-lg font-semibold ${toneClassName}`}>{title}</h3>
        <span
          className={
            toneClassName.includes('rose')
              ? 'tm-badge tm-badge-danger tm-chip tm-chip-danger'
              : 'tm-badge tm-badge-note tm-chip tm-chip-muted'
          }
        >
          {count}
        </span>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

type CompletedTodayEntry = TaskCompletion & { completedAtLabel: string };
type CompletedHistoryEntry = TaskCompletion & { completedAtLabel?: string };

type CompletionFeedback = {
  id: string;
  taskId: string;
  completionEventId: string;
  message: string;
  xpDelta: number;
  rewardMessage?: string;
};

type PendingTaskCompletion = {
  taskId: string;
};

type CompletionFloatFx = {
  id: string;
  xpDelta: number;
  originX: number;
  originY: number;
};

const formatTimeOfDay = (value: unknown, locale: AppLocale = 'ru') => {
  const timestamp = parseEventTimestamp(value);
  if (Number.isNaN(timestamp)) return null;
  return dateLabelFormatter(locale, false).format(timestamp);
};

const shouldShowTaskStreak = (streak?: StreakState | null): streak is StreakState =>
  Boolean(streak && (streak.currentCount > 0 || streak.bestCount > 0));

const formatTaskStreakLabel = (
  streak: StreakState,
  copy = TODAY_COPY.ru
) => copy.streakLabel(streak.currentCount, streak.bestCount);

function TodayRewardStrip({
  xp,
  nextReward,
  emptyReason,
  highlighted,
  onOpenRewards
}: {
  xp: number;
  nextReward: Reward | null;
  emptyReason: 'none' | 'claimed' | 'cooldown';
  highlighted?: boolean;
  onOpenRewards?: () => void;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const rewardProgressPercent = nextReward ? getRewardProgressPercent(xp, nextReward.cost) : 0;
  const emptyTitle = emptyReason === 'cooldown' ? copy.rewardsPaused
    : emptyReason === 'claimed' ? copy.rewardsClaimed : copy.rewardNotSelected;
  const rewardProgressValue = nextReward ? Math.min(xp, nextReward.cost) : 0;
  const remainingXp = nextReward ? Math.max(nextReward.cost - xp, 0) : 0;
  const rewardState =
    !nextReward
      ? 'empty'
      : remainingXp === 0
      ? 'unlocked'
      : rewardProgressValue > 0
      ? 'progress'
      : 'locked';
  const rewardKicker =
    rewardState === 'unlocked'
      ? copy.elegant.rewardKickerUnlocked
      : nextReward
      ? copy.elegant.rewardKickerNext
      : copy.elegant.rewardKickerEmpty;
  const rewardStatusLabel =
    rewardState === 'unlocked'
      ? copy.elegant.rewardStatusReady
      : rewardState === 'progress'
      ? copy.elegant.rewardStatusProgress(remainingXp)
      : rewardState === 'locked'
      ? copy.elegant.rewardStatusLocked(nextReward?.cost ?? 0)
      : copy.elegant.rewardStatusEmpty;
  const rewardActionLabel =
    rewardState === 'unlocked'
      ? copy.elegant.rewardActionClaim
      : nextReward
      ? copy.elegant.rewardActionOpen
      : copy.elegant.rewardActionSelect;

  return (
    <section
      className={[
        'tm-panel-soft tm-summary-panel tm-today-reward-strip tm-today-reward-card',
        `tm-today-reward-state-${rewardState}`,
        highlighted && nextReward ? 'tm-today-reward-strip-active' : ''
      ]
        .filter(Boolean)
        .join(' ')}
      data-reward-state={rewardState}
    >
      <div className="tm-today-summary-header">
        <div className="min-w-0">
          <p className="tm-today-reward-kicker tm-elegant-reward-only">{rewardKicker}</p>
          <h2 className="text-lg font-semibold tm-title tm-today-reward-title">
            {nextReward ? nextReward.name : emptyTitle}
          </h2>
        </div>
        {nextReward ? (
          <p className="tm-today-reward-remaining tm-today-reward-header-remaining tm-legacy-reward-only">
            {remainingXp > 0 ? copy.rewardRemaining(remainingXp) : copy.rewardUnlocked}
          </p>
        ) : null}
        <p className="tm-today-reward-state-label tm-elegant-reward-only">
          {rewardStatusLabel}
        </p>
      </div>

      {nextReward ? (
        <div className="tm-today-reward-progress">
          <div className="tm-today-reward-meta">
            <p className="tm-today-reward-progress-value">
              {rewardProgressValue} / {nextReward.cost} XP
            </p>
          </div>
          <RewardProgressBar value={rewardProgressPercent} />
        </div>
      ) : (
        <>
          <div className="space-y-2 tm-legacy-reward-only">
            <p className="tm-today-reward-remaining">
              {emptyReason === 'cooldown' ? copy.cooldownHint : copy.rewardEmptyHint}
            </p>
            <p className="tm-today-reward-subline">{copy.currentXp(xp)}</p>
          </div>
          <p className="tm-today-reward-remaining tm-elegant-reward-only">
            {emptyReason === 'cooldown' ? copy.cooldownHint : copy.elegant.rewardEmptyHint}
          </p>
        </>
      )}

      {onOpenRewards && (
        <button type="button" className="tm-button tm-button-ghost tm-button-sm tm-legacy-reward-only justify-self-start"
          onClick={onOpenRewards}>
          {copy.openShop}
        </button>
      )}
      <div className="tm-today-reward-footer tm-elegant-reward-footer">
        <p className="tm-today-reward-subline">
          {nextReward
            ? rewardState === 'unlocked'
              ? copy.elegant.rewardUnlockedHint
              : copy.elegant.rewardProgressHint
            : copy.currentXp(xp)}
        </p>
        <button
          type="button"
          onClick={onOpenRewards}
          className={
            'tm-button tm-button-sm tm-today-reward-action ' +
            (rewardState === 'unlocked' ? 'tm-button-gold' : 'tm-button-ghost')
          }
          disabled={!onOpenRewards}
        >
          {rewardActionLabel}
        </button>
      </div>
    </section>
  );
}

function highlightMatch(text: string, query: string) {
  if (!query) return text;
  const start = text.toLowerCase().indexOf(query);
  if (start < 0) return text;
  const end = start + query.length;
  return <>{text.slice(0, start)}<mark className="bg-amber-400/30 text-inherit">{text.slice(start, end)}</mark>{text.slice(end)}</>;
}

function CompletedTodaySection({
  query = '',
  entries,
  historyEntries,
  historyTotalCount,
  totalCount,
  expanded,
  historyExpanded,
  onToggle,
  onToggleHistory,
  onUndo,
  onUndoHistory,
  busyTaskId,
  busyHistoryEventId,
  emptyStateText,
  taskStreakById
}: {
  query?: string;
  entries: CompletedTodayEntry[];
  historyEntries: CompletedHistoryEntry[];
  historyTotalCount: number;
  totalCount: number;
  expanded: boolean;
  historyExpanded: boolean;
  onToggle: () => void;
  onToggleHistory: () => void;
  onUndo: (entry: CompletedTodayEntry) => void;
  onUndoHistory: (entry: CompletedHistoryEntry) => void;
  busyTaskId: string | null;
  busyHistoryEventId: string | null;
  emptyStateText: string;
  taskStreakById: Map<string, StreakState>;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  return (
    <section className="tm-panel-soft tm-completed-today-section p-4 space-y-3">
      <button
        type="button"
        onClick={onToggle}
        className="tm-summary-toggle"
        aria-expanded={expanded}
      >
        <div className="min-w-0">
          <span className="text-lg font-semibold tm-title">{copy.completedTodayTitle(totalCount)}</span>
          <p className="text-xs text-amber-200/70">
            {totalCount > 0 ? copy.completedTodayEarned : copy.completedTodayEmpty}
          </p>
        </div>
        <span
          aria-hidden="true"
          className={`tm-summary-chevron ${expanded ? 'tm-summary-chevron-open' : ''}`}
        >
          v
        </span>
      </button>
      {expanded ? (
        entries.length > 0 ? (
          <div className="space-y-2">
            <TaskListBatch items={entries}>{(entry) => {
                const taskStreak = taskStreakById.get(entry.task.id);
                const completionReward = getCompletionRewardText(entry.task);
                return (
                  <div key={`completed-today-${entry.task.id}-${entry.occurredAt}`} className="tm-card tm-completed-today-item px-3 py-3">
                    <div className="min-w-0 space-y-1">
                      <p className="tm-task-title tm-task-title-muted line-through">
                        {highlightMatch(entry.task.title, query)}
                      </p>
                      <p className="text-xs text-amber-200/70 flex flex-wrap items-center gap-2">
                        <span>{formatXpDelta(entry.xpDelta)}</span>
                        {entry.completedAtLabel ? <span>{entry.completedAtLabel}</span> : null}
                        {entry.task.periodicity === 'daily' && shouldShowTaskStreak(taskStreak) ? (
                          <span>{formatTaskStreakLabel(taskStreak, copy)}</span>
                        ) : null}
                      </p>
                      {completionReward ? (
                        <p className="tm-completed-reward-trace">
                          {copy.completionRewardTrace(completionReward)}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => onUndo(entry)}
                      className="tm-button tm-button-ghost tm-button-sm tm-completed-today-undo"
                      disabled={busyTaskId === entry.task.id}
                    >
                      {busyTaskId === entry.task.id ? copy.undoing : copy.undo}
                    </button>
                  </div>
                );
            }}</TaskListBatch>
          </div>
        ) : (
          <p className="text-sm text-amber-200/70">{emptyStateText}</p>
        )
      ) : null}
      {expanded ? (
        <div className="pt-2 tm-divider space-y-3">
          <button
            type="button"
            onClick={onToggleHistory}
            className="tm-button tm-button-ghost tm-button-sm w-full sm:w-auto"
            disabled={historyTotalCount === 0}
            aria-expanded={historyExpanded}
          >
            {copy.completedEarlier(historyTotalCount)}
          </button>
          {historyExpanded ? (
            historyEntries.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-amber-200/70">
                  {copy.completedHistoryShown(historyEntries.length)}
                </p>
                {historyEntries.map((entry) => {
                  const taskStreak = taskStreakById.get(entry.task.id);
                  const completionReward = getCompletionRewardText(entry.task);
                  return (
                    <div
                      key={`completed-history-${entry.eventId}`}
                      className="tm-card tm-completed-today-item px-3 py-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="tm-task-title tm-task-title-muted line-through">
                          {highlightMatch(entry.task.title, query)}
                        </p>
                        <p className="text-xs text-amber-200/70 flex flex-wrap items-center gap-2">
                          <span>{formatXpDelta(entry.xpDelta)}</span>
                          {entry.completedAtLabel ? <span>{entry.completedAtLabel}</span> : null}
                          {entry.task.periodicity === 'daily' && shouldShowTaskStreak(taskStreak) ? (
                            <span>{formatTaskStreakLabel(taskStreak, copy)}</span>
                          ) : null}
                        </p>
                        {completionReward ? (
                          <p className="tm-completed-reward-trace">
                            {copy.completionRewardTrace(completionReward)}
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => onUndoHistory(entry)}
                        className="tm-button tm-button-ghost tm-button-sm tm-completed-today-undo"
                        disabled={busyHistoryEventId === entry.eventId}
                      >
                        {busyHistoryEventId === entry.eventId ? copy.undoing : copy.undo}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-amber-200/70">{copy.noCompletedHistory}</p>
            )
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function WeekdaySelector({
  value,
  onChange,
  disabled
}: {
  value?: AllowedWeekday[];
  onChange: (value: AllowedWeekday[] | undefined) => void;
  disabled?: boolean;
}) {
  const normalizedValue = normalizeAllowedWeekdays(value);

  const toggleWeekday = (weekday: AllowedWeekday) => {
    const current = normalizedValue ?? [];
    const next = current.includes(weekday)
      ? current.filter((item) => item !== weekday)
      : [...current, weekday];
    onChange(normalizeAllowedWeekdays(next));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label className="block text-sm tm-label">Дни выполнения</label>
        <span className="text-xs text-amber-200/70">
          {formatAllowedWeekdaysLabel(normalizedValue)}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`tm-button tm-button-sm ${
            normalizedValue ? 'tm-button-ghost' : 'tm-button-primary'
          }`}
          onClick={() => onChange(undefined)}
          disabled={disabled}
        >
          Любой день
        </button>
        <button
          type="button"
          className={`tm-button tm-button-sm ${
            weekdaySelectionsEqual(normalizedValue, WEEKDAY_WORKDAYS)
              ? 'tm-button-primary'
              : 'tm-button-ghost'
          }`}
          onClick={() => onChange(WEEKDAY_WORKDAYS)}
          disabled={disabled}
        >
          Будни
        </button>
        <button
          type="button"
          className={`tm-button tm-button-sm ${
            weekdaySelectionsEqual(normalizedValue, WEEKDAY_WEEKENDS)
              ? 'tm-button-primary'
              : 'tm-button-ghost'
          }`}
          onClick={() => onChange(WEEKDAY_WEEKENDS)}
          disabled={disabled}
        >
          Выходные
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {(Object.entries(WEEKDAY_LABELS_SHORT) as Array<[string, string]>).map(([weekday, label]) => {
          const numericWeekday = Number(weekday) as AllowedWeekday;
          const active = normalizedValue?.includes(numericWeekday) ?? false;
          return (
            <button
              key={weekday}
              type="button"
              className={`tm-button tm-button-sm ${active ? 'tm-button-primary' : 'tm-button-ghost'}`}
              onClick={() => toggleWeekday(numericWeekday)}
              disabled={disabled}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-amber-200/70">
        Оставь без выбора, если задачу можно делать в любой день.
      </p>
    </div>
  );
}

function CompletionFeedbackToast({ feedback, disabled, onUndo }: {
  feedback: CompletionFeedback; disabled: boolean; onUndo: () => void;
}) {
  const { locale } = useLocale();
  return createPortal(
    <div className="tm-today-feedback-toast tm-task-action-notice" role="status" aria-live="polite">
      <span className="tm-pill tm-chip tm-chip-xp">{formatXpDelta(feedback.xpDelta)}</span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-amber-50 truncate max-w-[14rem] sm:max-w-[20rem]">
          {feedback.message}
        </p>
        {feedback.rewardMessage ? (
          <p className="tm-completion-feedback-reward truncate max-w-[14rem] sm:max-w-[20rem]">
            {feedback.rewardMessage}
          </p>
        ) : null}
      </div>
      <button type="button" disabled={disabled} onClick={onUndo}>{TODAY_COPY[locale].undo}</button>
    </div>,
    document.getElementById('tm-themed-portal-root') ?? document.body
  );
}

function TaskCompletionFloatFx({ fx }: { fx: CompletionFloatFx }) {
  return (
    <div
      className="tm-task-complete-fx"
      style={{ left: `${fx.originX}px`, top: `${fx.originY}px` }}
      aria-hidden="true"
    >
      <span className="tm-task-complete-fx-xp">{formatXpDelta(fx.xpDelta)}</span>
    </div>
  );
}

/** One live details body for the native card and the Studio overlay. */
function ExecutionTaskDetails({ task, planning, busy, id, showProgress, onMoveToBucket, onProgressChange, onChecklistItemToggle }: {
  task: Task;
  planning: boolean;
  busy: boolean;
  id?: string;
  showProgress?: boolean;
  onMoveToBucket: (task: Task, bucket: TaskBucket) => void;
  onProgressChange: (task: Task, value: number) => void;
  onChecklistItemToggle: (task: Task, itemId: string) => void;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const checklistItems = useMemo(() => Array.isArray(task.checklist)
    ? [...task.checklist].sort((a, b) => a.order - b.order) : [], [task.checklist]);
  const commentValue = task.comment?.trim();
  return <div id={id} className="tm-task-details space-y-3">
    {planning ? <div className="space-y-2">
      <p className="tm-task-details-title">{copy.queue}</p>
      <div className="flex flex-wrap gap-2">
        {TODAY_QUEUE_TABS.map((bucket) => <button key={`${task.id}-${bucket}`} type="button"
          onClick={() => onMoveToBucket(task, bucket)}
          className={`tm-button tm-button-sm ${task.bucket === bucket ? 'tm-button-gold' : 'tm-button-ghost'}`}
          aria-pressed={task.bucket === bucket} disabled={busy}>{copy.bucketActionLabels[bucket]}</button>)}
      </div>
    </div> : null}
    {checklistItems.length ? <div className="space-y-2">
      <p className="tm-task-details-title">{copy.checklist}</p>
      <div className="space-y-2">
        {checklistItems.map((item) => <label key={item.id} className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={item.done} onChange={() => onChecklistItemToggle(task, item.id)}
            className="mt-1 h-4 w-4 accent-amber-500" disabled={busy} />
          <span className={`tm-task-checklist-item ${item.done ? 'tm-task-checklist-item-done line-through text-amber-200/60' : ''}`}>
            {item.text}
          </span>
        </label>)}
      </div>
    </div> : null}
    {showProgress || task.progressEnabled ? <TaskProgressControls value={normalizeProgressValue(task.progressValue ?? 0)}
      onChange={(value) => onProgressChange(task, value)} disabled={busy} /> : null}
    {commentValue ? <div className="tm-task-comment-panel">
      <p className="tm-task-details-title">{copy.comment}</p>
      <p className="tm-task-details-text whitespace-pre-wrap">{commentValue}</p>
    </div> : null}
  </div>;
}

function ExecutionTaskCard({
  task,
  query,
  queue,
  projectLabel,
  displayPosition,
  expanded,
  planning,
  completing,
  overdue,
  streak,
  quotaStatus,
  busy,
  deleting,
  onComplete,
  onPlan,
  onFocusTask,
  onToggleDetails,
  onMoveToBucket,
  onEdit,
  onDelete,
  onSkip,
  onLogAtDate,
  onAddToCalendar,
  onProgressChange,
  onChecklistItemToggle,
  moveTargets,
  onReorder,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  dragEnabled,
  dragging,
  dragOver
}: {
  task: Task;
  query: string;
  queue: TodayQueueTab;
  projectLabel?: string;
  displayPosition: number;
  expanded: boolean;
  planning: boolean;
  completing?: boolean;
  overdue?: boolean;
  streak?: StreakState;
  quotaStatus?: {
    done: number;
    count: number;
    percent: number;
    reached: boolean;
    per: 'week' | 'month';
  };
  busy: boolean;
  deleting: boolean;
  onComplete: (task: Task, origin?: { x: number; y: number }) => void;
  onPlan: (task: Task) => void;
  onFocusTask: (task: Task) => void;
  onToggleDetails: (task: Task) => void;
  onMoveToBucket: (task: Task, bucket: TaskBucket) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  onSkip: (task: Task) => void;
  onLogAtDate: (task: Task) => void;
  onAddToCalendar: (task: Task) => void;
  onProgressChange: (task: Task, value: number) => void;
  onChecklistItemToggle: (task: Task, itemId: string) => void;
  moveTargets?: TaskMoveTargets;
  onReorder: (task: Task, direction: keyof TaskMoveTargets) => void;
  onDragStart: (event: DragEvent<HTMLElement>, taskId: string) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDrop: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragEnd: () => void;
  dragEnabled: boolean;
  dragging: boolean;
  dragOver: boolean;
}) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const rarityStyle = RARITY_STYLES[task.rarity] ?? RARITY_STYLES.common;
  const taskValue = getTaskValue(task);
  const taskValueToneClass = getTaskValueToneClass(taskValue);
  const deadlineDate = overdue ? getCurrentPeriodDeadline(task) : getNextDeadlineDate(task);
  const deadlineLabel = formatDeadline(deadlineDate, locale);
  const overdueLabel = overdue ? formatOverdueLabel(deadlineDate, new Date(), copy.relativeTime) : null;
  const dueSoonMeta = overdue ? null : getDueSoonMeta(deadlineDate, new Date(), copy.relativeTime, locale);
  const commentValue = task.comment?.trim();
  const commentPreview = query
    ? searchPreview(query, commentValue ?? '', ...(task.checklist ?? []).map(item => item.text))
    : commentValue && commentValue.length > 120 ? `${commentValue.slice(0, 117)}...` : commentValue;
  const completionReward = getCompletionRewardText(task);
  const progressEnabled = Boolean(task.progressEnabled);
  const progressValue = normalizeProgressValue(task.progressValue ?? 0);
  const streakLabel = shouldShowTaskStreak(streak) ? formatTaskStreakLabel(streak as StreakState, copy) : null;
  const skillTags = Array.isArray(task.skillTags)
    ? task.skillTags.map((tag) => tag.trim()).filter(Boolean)
    : [];
  const checklistItems = useMemo(() => {
    if (!Array.isArray(task.checklist)) return [];
    return [...task.checklist].sort((a, b) => a.order - b.order);
  }, [task.checklist]);
  const hasChecklist = checklistItems.length > 0;
  const checklistProgress = getChecklistProgressPercent(checklistItems);
  const queuePeriodLabel = quotaStatus?.per === 'month' ? copy.month : copy.week;
  const showDetails = expanded || planning;
  const showPenaltyAction = queue === 'today';
  const detailsLabel = showDetails ? copy.hideDetails : copy.showDetails;
  const planLabel = planning ? copy.hideMove : copy.move;
  const detailsId = `task-details-${task.id}`;
  const actionRailClassName = 'tm-task-action-rail';
  const completeActionClassName = 'tm-button tm-button-primary tm-task-action-complete';
  const moreActionClassName = 'tm-button tm-button-ghost tm-task-action-more';
  const [menuOpen, setMenuOpen] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const portalThemeClassName = getPortalThemeClassName();
  const suppressTitleClickRef = useRef(false);
  const menuHandlers: TaskMenuHandlers<Task> = {
    details: onToggleDetails, focus: onFocusTask, plan: onPlan, 'log-date': onLogAtDate,
    up: (item) => onReorder(item, 'up'), down: (item) => onReorder(item, 'down'),
    calendar: onAddToCalendar, edit: onEdit, skip: onSkip, delete: onDelete
  };

  const handleTitleDragStart = (event: DragEvent<HTMLElement>) => {
    suppressTitleClickRef.current = true;
    onDragStart(event, task.id);
  };

  const handleTitleDragEnd = () => {
    onDragEnd();
    window.setTimeout(() => {
      suppressTitleClickRef.current = false;
    }, 0);
  };

  const handleTitleToggle = () => {
    if (suppressTitleClickRef.current || dragging) return;
    onToggleDetails(task);
  };

  return (
    <div
      ref={cardRef}
      className={`tm-card tm-task-card-shell ${menuOpen ? 'tm-task-card-shell-menu-open' : ''} ${
        completing ? 'tm-task-card-shell-completing' : ''
      } ${dragging ? 'tm-dragging' : ''} ${dragOver ? 'tm-drag-over' : ''} ${
        overdue ? 'tm-task-card-overdue' : ''
      } ${rarityStyle.accent} border-l-4 ${rarityStyle.border} px-3 py-2.5 sm:px-3.5 flex flex-col gap-2.5`}
      onDragOver={(event) => onDragOver(event, task.id)}
      onDrop={(event) => onDrop(event, task.id)}
    >
      <div className="tm-task-card-main">
        <div className="tm-task-card-copy">
          <div className="tm-task-card-head">
            <button
              type="button"
              onClick={handleTitleToggle}
              draggable={dragEnabled && !busy}
              onDragStart={handleTitleDragStart}
              onDragEnd={handleTitleDragEnd}
              className={`tm-task-title-trigger basis-full min-w-0 sm:basis-auto sm:flex-1 ${
                dragEnabled && !busy ? 'tm-task-title-drag-enabled' : ''
              }`}
              aria-expanded={showDetails}
              aria-controls={detailsId}
              title={
                dragEnabled && !busy
                  ? copy.dragDetailsHint
                  : detailsLabel
              }
            >
              <span className="tm-task-order-number">{displayPosition}</span>
              <span
                className={`tm-task-title tm-task-title-rarity ${taskValueToneClass} min-w-0 flex-1 whitespace-normal break-words`}
              >
                {highlightMatch(task.title, query)}
              </span>
            </button>
            {overdueLabel || dueSoonMeta || planning ? (
              <div className="tm-task-card-flags flex basis-full flex-wrap items-center gap-2 sm:basis-auto">
                {overdueLabel ? (
                  <span className="tm-badge tm-badge-danger tm-chip tm-chip-danger">{overdueLabel}</span>
                ) : null}
                {dueSoonMeta ? (
                  <span
                    className={`tm-badge tm-chip ${
                      dueSoonMeta.urgency === 'critical'
                        ? 'tm-badge-danger tm-chip-danger'
                        : 'tm-badge-note tm-chip-warning'
                    }`}
                  >
                    {dueSoonMeta.label}
                  </span>
                ) : null}
                {planning ? (
                  <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{copy.planningBadge}</span>
                ) : null}
              </div>
            ) : null}
          </div>
          <p className="text-sm text-amber-200/80 flex flex-wrap items-center gap-2">
            <span>
              {copy.periodicityLabels[task.periodicity]} · <span className={rarityStyle.text}>{copy.rarityLabels[task.rarity]}</span> ·{' '}
              {copy.valueLabel} {taskValue}
            </span>
          </p>
          {completionReward ? (
            <p className="tm-task-completion-reward">
              {highlightMatch(copy.completionRewardLabel(completionReward), query)}
            </p>
          ) : null}
          {projectLabel ? (
            <div>
              <span className="tm-project-chip tm-chip tm-chip-project">{highlightMatch(projectLabel, query)}</span>
            </div>
          ) : null}
          {hasChecklist ? (
            <ChecklistProgressBar value={checklistProgress} />
          ) : progressEnabled ? (
            <TaskProgressBar value={progressValue} />
          ) : null}
          {skillTags.length ? (
            <div className="tm-task-tags">
              {skillTags.map((tag, index) => (
                <span key={`${task.id}-tag-${index}`} className="tm-task-tag tm-chip tm-chip-muted tm-chip-sm">
                  {highlightMatch(tag, query)}
                </span>
              ))}
            </div>
          ) : null}
          {deadlineLabel ? (
            <p className="text-sm text-amber-200/70">{deadlineLabel}</p>
          ) : null}
          {commentPreview && !showDetails ? (
            <p className="text-sm text-amber-100/90 whitespace-pre-wrap">{highlightMatch(commentPreview, query)}</p>
          ) : null}
          {quotaStatus ? (
            <p className="text-xs text-amber-200/70">
              {copy.quota}: {quotaStatus.done} / {quotaStatus.count} · {queuePeriodLabel}
            </p>
          ) : null}
          {task.periodicity === 'daily' && streakLabel ? (
            <p className="tm-task-streak text-xs text-emerald-200/75">{streakLabel}</p>
          ) : null}
        </div>
        <div className={actionRailClassName}>
          <button
            type="button"
            onClick={() => {
              const rect = cardRef.current?.getBoundingClientRect();
              const origin = rect
                ? {
                    x: rect.left + rect.width / 2,
                    y: rect.top + Math.min(rect.height - 18, rect.height * 0.82)
                  }
                : undefined;
              onComplete(task, origin);
            }}
            className={`${completeActionClassName} ${completing ? 'tm-task-action-complete-active' : ''}`}
            disabled={busy}
            aria-label={copy.completeAria(task.title)}
            title={copy.complete}
          >
            ✓
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={moreActionClassName}
            ref={moreButtonRef}
            disabled={busy}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={copy.moreAria(task.title)}
            title={copy.more}
          >
            ...
          </button>
        </div>
      </div>
      {menuOpen && moreButtonRef.current ? <TaskActionMenu
        anchor={moreButtonRef.current} label={copy.actionsFor(task.title)}
        copy={{ ...copy, details: detailsLabel, plan: planLabel }}
        busy={busy} deleting={deleting} showPenaltyAction={showPenaltyAction}
        moveTargets={moveTargets}
        themeClassName={portalThemeClassName} onClose={() => setMenuOpen(false)}
        onAction={(action) => runTaskMenuAction(action, task, menuHandlers)}
      /> : null}
      {showDetails ? <ExecutionTaskDetails id={detailsId} task={task} planning={planning} busy={busy}
        onMoveToBucket={onMoveToBucket} onProgressChange={onProgressChange}
        onChecklistItemToggle={onChecklistItemToggle} /> : null}
    </div>
  );
}

function TodayTaskWorkspace({
  horizontal,
  children
}: {
  horizontal: boolean;
  children: ReactNode;
}) {
  return horizontal ? <div className="tm-today-work-column">{children}</div> : <>{children}</>;
}

export function TodayPage({
  onOpenRewards,
  elegantProgressRingEnabled = true,
  instrumentHorizontalLayout = false,
  studio3dEnabled = false,
  onStudioVisibilityChange,
  studioRealisticLighting = true,
  studioCompletionLiquid = true,
  onNavigate,
  onOpenResult
}: TodayPageProps) {
  const { locale } = useLocale();
  const copy = TODAY_COPY[locale];
  const currentTime = useCurrentTime();
  const referenceDate = useMemo(() => new Date(currentTime), [currentTime]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [ledgerEvents, setLedgerEvents] = useState<LedgerEvent[]>([]);
  const [initialView] = useState<{
    filter?: TaskFilter;
    searchQuery?: string;
    activeQueue?: TodayQueueTab;
    sortMode?: TaskSort;
    result?: SearchTarget;
  }>(() => window.history.state?.taskmanToday ?? {});
  const [filter, setFilter] = useState<TaskFilter>(TASK_FILTERS.find(value => value === initialView.filter) ?? 'all');
  const [searchQuery, setQuery] = useState(typeof initialView.searchQuery === 'string' ? initialView.searchQuery : '');
  const [returnResult, setReturnResult] = useState(initialView.result);
  const setSearchQuery = (value: string) => {
    setReturnResult(undefined);
    setQuery(value);
  };
  const [activeQueue, setActiveQueue] = useState<TodayQueueTab>(
    TODAY_QUEUE_TABS.find(value => value === initialView.activeQueue) ?? 'today'
  );
  const [xp, setXp] = useState(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [pinnedRewardIds, setPinnedRewardIds] = useState<string[]>([]);
  const [skillOptions, setSkillOptions] = useState<string[]>([]);
  const [appNotes, setAppNotes] = useState<AppSearchNoteEntry[]>([]);
  const [skillSearchItems, setSkillSearchItems] = useState<SkillSearchItem[]>([]);
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loggingTaskId, setLoggingTaskId] = useState<string | null>(null);
  const [logDateTask, setLogDateTask] = useState<Task | null>(null);
  const [logDateValue, setLogDateValue] = useState(() => toLocalInputValue(new Date()));
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [calendarTask, setCalendarTask] = useState<Task | null>(null);
  const [calendarValue, setCalendarValue] = useState('');
  const midnight = startOfLocalDay(referenceDate).getTime();
  const day = useMemo(() => new Date(midnight), [midnight]);
  const { today: todayCompletions, history: completedHistoryEntries, currentEvents, dailyXp } =
    useMemo(() => buildTodayHistory(tasks, ledgerEvents, day), [tasks, ledgerEvents, day]);
  // Deadlines change every minute, but the current period changes only at midnight.
  const taskStatusById = useMemo(
    () => buildTaskStatusById(tasks, currentEvents, referenceDate),
    [tasks, currentEvents, referenceDate]
  );
  const completedTodayCount = todayCompletions.length;
  const [sortOpen, setSortOpen] = useState(false);
  const [sortMode, setSortMode] = useState<TaskSort>(
    TASK_SORTS.find(option => option.value === initialView.sortMode)?.value ?? 'manual'
  );
  const rememberView = (result?: SearchTarget) => {
    if (readLocation().route !== 'today') return;
    const taskmanToday = { filter, searchQuery, activeQueue, sortMode, result };
    window.history.replaceState({ ...window.history.state, taskmanToday }, '');
  };
  const openResult = (result: SearchTarget) => {
    rememberView(result);
    onOpenResult(result);
  };
  useEffect(() => {
    // Some mobile browsers throttle history writes. Save the latest text on blur or reload.
    const input = document.activeElement;
    const save = () => rememberView(returnResult);
    if (input?.id !== 'task-search-inline' || !searchQuery) {
      save();
      return;
    }
    const timer = window.setTimeout(save, 400);
    input.addEventListener('blur', save);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearTimeout(timer);
      input.removeEventListener('blur', save);
      window.removeEventListener('pagehide', save);
    };
  }, [filter, searchQuery, activeQueue, sortMode, returnResult]);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [expandedChecklistIds, setExpandedChecklistIds] = useState<Record<string, boolean>>({});
  const [planningTaskId, setPlanningTaskId] = useState<string | null>(null);
  const [showCompletedToday, setShowCompletedToday] = useState(true);
  const [showCompletedHistory, setShowCompletedHistory] = useState(false);
  const [completionFeedback, setCompletionFeedback] = useState<CompletionFeedback | null>(null);
  const [pendingTaskCompletion, setPendingTaskCompletion] = useState<PendingTaskCompletion | null>(null);
  const [completionFloatFx, setCompletionFloatFx] = useState<CompletionFloatFx | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const reorderInFlight = useRef(false);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [removingHistoryEventId, setRemovingHistoryEventId] = useState<string | null>(null);
  const [studioUndoEventId, setStudioUndoEventId] = useState<string | null>(null);
  const studioUndoRef = useRef<string | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const completingRef = useRef(false);
  const mountedRef = useRef(false);
  const loadRequestRef = useRef(0);
  const [loadError, setLoadError] = useState(false);
  const completionFloatFxTimerRef = useRef<number | null>(null);
  const [studioCapabilityRetryKey, setStudioCapabilityRetryKey] = useState(0);
  const { studioAllowData, allowStudioData } = useStudioView();
  const studioCapability = useRetro3DCapabilities(
    { honorSaveData: !studioAllowData }, studio3dEnabled, studioCapabilityRetryKey
  );
  const [studioReady, setStudioReady] = useState(false);
  const [studioRuntimeReason, setStudioRuntimeReason] = useState<Retro3DFallbackReason | null>(null);
  const [studioNativeMode, setStudioNativeMode] = useState<'manual' | 'search' | 'tasks' | 'runtime' | null>(null);
  const [studioTaskMenu, setStudioTaskMenu] = useState<{
    taskId: string; pointer: { clientX: number; clientY: number }; completed: boolean;
  } | null>(null);
  const [studioTaskDetails, setStudioTaskDetails] = useState<{ taskId: string; planning: boolean } | null>(null);
  const [studioTaskOperation, setStudioTaskOperation] = useState(false);
  const studioTaskOperationRef = useRef(false);
  const studioDomRef = useRef<HTMLDivElement>(null);
  const studioVisible = studio3dEnabled && studioReady && !studioNativeMode && !loadError
    && studioCapability.supported && (!loading || tasks.length > 0);
  const focus = useTaskFocus(tasks, taskStatusById, !loading && !loadError);
  const studioInteractionBlocked = Boolean(focus.expanded || studioTaskMenu || studioTaskDetails || studioTaskOperation
    || adding || editingTask || calendarTask || logDateTask || studioUndoEventId
    || deletingTaskId || loggingTaskId || pendingTaskCompletion);

  useEffect(() => {
    setStudioTaskMenu(null);
    setStudioTaskDetails(null);
  }, [studioVisible, activeQueue, filter, sortMode, searchQuery]);
  useEffect(() => {
    const exists = (id: string) => tasks.some((task) => task.id === id && !task.archived);
    setStudioTaskMenu((current) => current && !exists(current.taskId) ? null : current);
    setStudioTaskDetails((current) => current && !exists(current.taskId) ? null : current);
  }, [tasks]);

  useEffect(() => {
    onStudioVisibilityChange?.(studioVisible);
  }, [onStudioVisibilityChange, studioVisible]);
  useEffect(() => () => {
    onStudioVisibilityChange?.(false);
  }, [onStudioVisibilityChange]);

  useEffect(() => {
    setStudioReady(false);
    setStudioNativeMode(studio3dEnabled && initialView.searchQuery ? 'search' : null);
    setStudioRuntimeReason(null);
  }, [studio3dEnabled, initialView]);
  useEffect(() => {
    if (!studio3dEnabled || studioNativeMode || loadError || !studioCapability.supported) setStudioReady(false);
  }, [loadError, studio3dEnabled, studioCapability.supported, studioNativeMode]);
  useEffect(() => {
    const native = studioDomRef.current;
    if (!native) return;
    const previous = native.inert;
    native.inert = studioVisible;
    return () => { native.inert = previous; };
  }, [studioVisible]);
  useEffect(() => {
    if (studioNativeMode !== 'search' && studioNativeMode !== 'tasks') return;
    if (studioNativeMode === 'search' && returnResult) return;
    const frame = window.requestAnimationFrame(() => {
      if (studioNativeMode === 'search') document.getElementById('task-search-inline')?.focus();
      else studioDomRef.current?.querySelector<HTMLElement>('[data-studio-native-handoff]')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [studioNativeMode, returnResult]);

  const logStorageCounts = async (tasksData: Task[], eventsData: LedgerEvent[]) => {
    if (!DEBUG_COUNTS) return;
    const [taskRows, ledgerRows, dailyRows, rewardRows] = await Promise.all([
      db.tasks.toArray(),
      db.ledgerEvents.toArray(),
      db.dailyLogs.toArray(),
      db.rewards.toArray()
    ]);
    const taskIds = new Set(taskRows.map((task) => task.id));
    const ledgerIds = new Set(ledgerRows.map((event) => event.id));
    const dailyIds = new Set(dailyRows.map((log) => log.id));
    const rewardIds = new Set(rewardRows.map((reward) => reward.id));
    const checklistItemsCount = taskRows.reduce(
      (total, task) => total + (Array.isArray(task.checklist) ? task.checklist.length : 0),
      0
    );
    const dedupeMap = new Map<string, number>();
    for (const task of taskRows) {
      const key = normalizeTaskDedupeKey(task);
      dedupeMap.set(key, (dedupeMap.get(key) ?? 0) + 1);
    }
    const duplicatedSignatures = Array.from(dedupeMap.entries()).filter(([, count]) => count > 1);
    console.groupCollapsed('[TodayPage] Storage counts');
    console.table({
      tasks_count: taskRows.length,
      tasks_distinct_id: taskIds.size,
      ledgerEvents_count: ledgerRows.length,
      ledgerEvents_distinct_id: ledgerIds.size,
      dailyLogs_count: dailyRows.length,
      dailyLogs_distinct_id: dailyIds.size,
      rewards_count: rewardRows.length,
      rewards_distinct_id: rewardIds.size,
      checklistItems_count: checklistItemsCount
    });
    console.log('Source: Dexie tables', {
      tasks: 'db.tasks',
      ledgerEvents: 'db.ledgerEvents',
      dailyLogs: 'db.dailyLogs',
      rewards: 'db.rewards',
      checklistItems: 'task.checklist[] embedded'
    });
    if (duplicatedSignatures.length > 0) {
      console.warn(
        '[TodayPage] Duplicate task signatures found',
        duplicatedSignatures.slice(0, 10)
      );
    }
    console.log('Loaded lists', {
      listTasks_count: tasksData.length,
      listEvents_count: eventsData.length
    });
    console.groupEnd();
  };

  const generateId = (): string => {
    const uuid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
    if (uuid) return uuid;
    const rand = Math.random().toString(16).slice(2);
    const time = Date.now().toString(16);
    return `${time}-${rand}-${Math.random().toString(16).slice(2, 10)}`;
  };

  const load = async () => {
    const requestId = ++loadRequestRef.current;
    if (!tasks.length) setLoading(true);
    try {
      const [
        t,
        eventsData,
        rewardsData,
        projectsData,
        pinned,
        stats,
        storedNotes,
        skillsNotes,
        balanceWheel
      ] = await Promise.all([
        listTasks(),
        listEvents(),
        db.rewards.toArray(),
        listProjects(),
        readPinnedRewards(),
        getAppMetaValue<SkillsStatsState>(SKILLS_STATS_META_KEY),
        getAppMetaValue<AppSearchNotesPayload | AppSearchNoteEntry[]>(NOTES_META_KEY),
        getAppMetaValue<SkillsNotesState>(SKILLS_NOTES_META_KEY),
        getAppMetaValue<BalanceWheelState>(BALANCE_WHEEL_META_KEY)
      ]);
      if (!mountedRef.current || requestId !== loadRequestRef.current) return;
      setTasks(t);
      setLedgerEvents(eventsData);
      setRewards(rewardsData);
      setProjects(projectsData);
      setPinnedRewardIds(pinned);
      setSkillOptions(buildSkillOptions(locale, stats));
      setAppNotes(normalizeAppSearchNotes(storedNotes).map(note => getLocalizedNoteDisplay(note, locale)));
      setSkillSearchItems(buildSkillSearchItems(locale, stats, skillsNotes, balanceWheel));
      setXp(computeXpBalance(eventsData));
      setLoadError(false);
      void logStorageCounts(t, eventsData);
    } catch {
      if (mountedRef.current && requestId === loadRequestRef.current) setLoadError(true);
    } finally {
      if (mountedRef.current && requestId === loadRequestRef.current) setLoading(false);
    }
  };

  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    mountedRef.current = true;
    void loadRef.current();
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void loadRef.current();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mountedRef.current = false;
      loadRequestRef.current += 1;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [locale]);

  useEffect(() => {
    setPlanningTaskId(null);
  }, [activeQueue]);

  useEffect(() => {
    if (!sortOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (!sortMenuRef.current) return;
      if (!sortMenuRef.current.contains(event.target as Node)) {
        setSortOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSortOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [sortOpen]);

  useEffect(() => {
    if (!completionFeedback) return;
    const timeoutId = window.setTimeout(() => {
      setCompletionFeedback(null);
    }, COMPLETION_FEEDBACK_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [completionFeedback]);

  useEffect(() => {
    return () => {
      if (completionFloatFxTimerRef.current !== null) {
        window.clearTimeout(completionFloatFxTimerRef.current);
      }
    };
  }, []);

  const sortedTasks = useMemo(() => {
    const getRaritySortValue = (task: Task) => RARITY_SORT_ORDER[task.rarity] ?? 0;
    const getCreatedSortValue = (task: Task) => Date.parse(task.createdAt ?? '') || 0;
    return [...tasks].sort((a, b) => {
      if (sortMode === 'rarity') {
        const rarityDelta = getRaritySortValue(b) - getRaritySortValue(a);
        if (rarityDelta !== 0) return rarityDelta;
      }
      if (sortMode === 'createdAt') {
        const createdDelta = getCreatedSortValue(b) - getCreatedSortValue(a);
        if (createdDelta !== 0) return createdDelta;
      }
      return getTaskSortValue(b) - getTaskSortValue(a);
    });
  }, [sortMode, tasks]);

  const projectsById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects]
  );

  const pendingTasks = useMemo(() => {
    return sortedTasks.filter((task) => (taskStatusById[task.id] ?? 'pending') === 'pending');
  }, [sortedTasks, taskStatusById]);

  const overdueTasks = useMemo(
    () => sortedTasks.filter((task) => (taskStatusById[task.id] ?? 'pending') === 'overdue'),
    [sortedTasks, taskStatusById]
  );

  const completedTasks = useMemo(() => {
    return sortedTasks.filter((task) => (taskStatusById[task.id] ?? 'pending') === 'completed');
  }, [sortedTasks, taskStatusById]);

  const missedTasks = useMemo(() => {
    return sortedTasks.filter((task) => (taskStatusById[task.id] ?? 'pending') === 'missed');
  }, [sortedTasks, taskStatusById]);

  const actionableTasks = useMemo(
    () =>
      sortedTasks.filter((task) => {
        const status = taskStatusById[task.id] ?? 'pending';
        return status === 'pending' || status === 'overdue';
      }),
    [sortedTasks, taskStatusById]
  );

  const surfacedTodayTaskIds = useMemo(() => {
    const now = referenceDate;
    return new Set(
      pendingTasks
        .filter((task) => shouldSurfaceTaskInToday(task, now))
        .map((task) => task.id)
    );
  }, [pendingTasks, referenceDate]);

  const surfacedDueSoonTaskIds = useMemo(() => {
    const now = referenceDate;
    return new Set(
      pendingTasks
        .filter((task) => !surfacedTodayTaskIds.has(task.id) && shouldSurfaceTaskDueSoon(task, now))
        .map((task) => task.id)
    );
  }, [pendingTasks, surfacedTodayTaskIds, referenceDate]);

  const dueSoonTasks = useMemo(() => {
    const now = referenceDate;
    return pendingTasks
      .filter((task) => surfacedDueSoonTaskIds.has(task.id))
      .sort((left, right) => {
        const leftDeadline = getNextDeadlineDate(left, now)?.getTime() ?? Number.POSITIVE_INFINITY;
        const rightDeadline = getNextDeadlineDate(right, now)?.getTime() ?? Number.POSITIVE_INFINITY;
        return leftDeadline - rightDeadline;
      });
  }, [pendingTasks, surfacedDueSoonTaskIds, referenceDate]);

  const todayTasks = useMemo(() => {
    const now = referenceDate;
    return pendingTasks.filter(
      (task) =>
        (task.bucket === 'today' || surfacedTodayTaskIds.has(task.id)) &&
        isTaskAllowedInTodayFlow(task, now)
    );
  }, [pendingTasks, surfacedTodayTaskIds, referenceDate]);

  const inboxTasks = useMemo(
    () =>
      pendingTasks.filter(
        (task) =>
          task.bucket === 'inbox' &&
          !surfacedTodayTaskIds.has(task.id) &&
          !surfacedDueSoonTaskIds.has(task.id)
      ),
    [pendingTasks, surfacedTodayTaskIds, surfacedDueSoonTaskIds]
  );

  const nextTasks = useMemo(
    () =>
      pendingTasks.filter(
        (task) =>
          task.bucket === 'next' &&
          !surfacedTodayTaskIds.has(task.id) &&
          !surfacedDueSoonTaskIds.has(task.id)
      ),
    [pendingTasks, surfacedTodayTaskIds, surfacedDueSoonTaskIds]
  );

  const backlogTasks = useMemo(
    () =>
      pendingTasks.filter(
        (task) =>
          task.bucket === 'backlog' &&
          !surfacedTodayTaskIds.has(task.id) &&
          !surfacedDueSoonTaskIds.has(task.id)
      ),
    [pendingTasks, surfacedTodayTaskIds, surfacedDueSoonTaskIds]
  );

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const searchActive = normalizedSearchQuery.length > 0;
  const filtersActive = filter !== 'all';
  const matchesTaskControls = (task: Task) => {
    if (filter !== 'all' && task.periodicity !== filter) return false;
    if (!searchActive) return true;
    const haystack = [
      task.title,
      task.comment ?? '',
      task.completionReward ?? '',
      task.projectId ? projectsById.get(task.projectId)?.title ?? '' : '',
      ...(task.checklist ?? []).map(item => item.text),
      ...(Array.isArray(task.skillTags) ? task.skillTags : [])
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedSearchQuery);
  };

  const visibleOverdueTasks = useMemo(
    () => overdueTasks.filter(matchesTaskControls),
    [overdueTasks, filter, normalizedSearchQuery]
  );

  const visibleTodayTasks = useMemo(
    () => todayTasks.filter(matchesTaskControls),
    [todayTasks, filter, normalizedSearchQuery]
  );

  const visibleDueSoonTasks = useMemo(
    () => dueSoonTasks.filter(matchesTaskControls),
    [dueSoonTasks, filter, normalizedSearchQuery]
  );

  const visibleInboxTasks = useMemo(
    () => inboxTasks.filter(matchesTaskControls),
    [inboxTasks, filter, normalizedSearchQuery]
  );

  const visibleNextTasks = useMemo(
    () => nextTasks.filter(matchesTaskControls),
    [nextTasks, filter, normalizedSearchQuery]
  );

  const visibleBacklogTasks = useMemo(
    () => backlogTasks.filter(matchesTaskControls),
    [backlogTasks, filter, normalizedSearchQuery]
  );

  const filteredMissedTasks = useMemo(
    () => missedTasks.filter(matchesTaskControls),
    [missedTasks, filter, normalizedSearchQuery]
  );

  const completedTodayEntries = useMemo<CompletedTodayEntry[]>(() => {
    const time = dateLabelFormatter(locale, false);
    return todayCompletions.map(entry => ({
      ...entry, completedAtLabel: time.format(entry.occurredAt)
    }));
  }, [todayCompletions, locale]);

  // A task can have thousands of history records. Match its text once per query.
  const matchingIds = useMemo(() => !searchActive && !filtersActive ? null
    : new Set(tasks.filter(matchesTaskControls).map(task => task.id)),
    [tasks, projectsById, filter, normalizedSearchQuery]);
  const visibleCompletedTodayEntries = useMemo(() => matchingIds
    ? completedTodayEntries.filter(entry => matchingIds.has(entry.task.id)) : completedTodayEntries,
    [completedTodayEntries, matchingIds]);
  const filteredCompletedHistoryEntries = useMemo(() => matchingIds
    ? completedHistoryEntries.filter(entry => matchingIds.has(entry.task.id)) : completedHistoryEntries,
    [completedHistoryEntries, matchingIds]);
  const visibleCompletedHistoryEntries = useMemo(() => {
    const date = dateLabelFormatter(locale, true);
    return filteredCompletedHistoryEntries.slice(0, 100).map(entry => ({
      ...entry, completedAtLabel: date.format(entry.occurredAt)
    }));
  }, [filteredCompletedHistoryEntries, locale]);

  const matchesAppSearchText = (values: unknown[]) => {
    if (!searchActive) return true;
    return values
      .map((value) => String(value ?? ''))
      .join(' ')
      .toLowerCase()
      .includes(normalizedSearchQuery);
  };

  const noteSearchResults = searchActive
    ? appNotes.filter((note) => matchesAppSearchText([note.title, note.summary, note.body]))
    : [];

  const skillSearchResults = searchActive
    ? skillSearchItems.filter((item) =>
        matchesAppSearchText([item.title, item.note, item.kind, copy.searchResultKinds[item.kind], item.value])
      )
    : [];

  const quotaStatusByTaskId = useMemo(
    () => getTaskQuotaProgress(tasks, ledgerEvents, day),
    [tasks, ledgerEvents, day]
  );

  const dailyTaskStreakById = useMemo(() => {
    const result = new Map<string, StreakState>();
    const eventsByTaskId = new Map<string, LedgerEvent[]>();

    for (const event of ledgerEvents) {
      if (event.kind !== 'task' || !event.taskId) continue;
      const bucket = eventsByTaskId.get(event.taskId);
      if (bucket) {
        bucket.push(event);
      } else {
        eventsByTaskId.set(event.taskId, [event]);
      }
    }

    for (const task of tasks) {
      if (task.periodicity !== 'daily') continue;
      result.set(
        task.id,
        computeTaskDailyStreak(eventsByTaskId.get(task.id) ?? [], task.id, day)
      );
    }

    return result;
  }, [ledgerEvents, tasks, day]);

  const statsTodayCount = todayTasks.length;
  const statsDueSoonCount = dueSoonTasks.length;
  const statsOverdueCount = overdueTasks.length;
  const todayOverviewStats = deriveTodayOverviewStats({
    completedTodayCount,
    todayPendingCount: statsTodayCount,
    dueSoonCount: statsDueSoonCount,
    overdueCount: statsOverdueCount
  });
  const statsRemainingCount = todayOverviewStats.progressRemainingCount;
  const statsInboxCount = inboxTasks.length;
  const statsXpBalance = xp;
  const queueCounts: Record<TodayQueueTab, number> = {
    today: todayOverviewStats.displayedTodayQueueCount,
    inbox: statsInboxCount,
    next: nextTasks.length,
    backlog: backlogTasks.length
  };
  const totalCurrentTasksCount = useMemo(
    () => completedTodayCount + actionableTasks.length,
    [actionableTasks.length, completedTodayCount]
  );
  const nextPreviewTasks = useMemo(() => visibleNextTasks.slice(0, 3), [visibleNextTasks]);
  const hasSearchOrFilters = searchActive || filtersActive;
  const gettingStarted = !loading && !loadError && !hasSearchOrFilters && activeQueue === 'today'
    && !ledgerEvents.length && !rewards.length && !projects.length;
  const firstRun = gettingStarted && !tasks.length;
  const showFirstTask = gettingStarted && tasks.length === 1 && visibleTodayTasks.length === 1
    && !instrumentHorizontalLayout && !studio3dEnabled;
  const isTodayDoneForNow =
    !loading &&
    !hasSearchOrFilters &&
    visibleOverdueTasks.length === 0 &&
    visibleDueSoonTasks.length === 0 &&
    visibleTodayTasks.length === 0 &&
    nextTasks.length > 0;
  const rewardStatuses = useRewardStatuses(rewards, ledgerEvents, xp);
  const nextReward = useMemo(
    () => nextRewardGoal(rewards, pinnedRewardIds, rewardStatuses),
    [rewards, pinnedRewardIds, rewardStatuses]
  );

  useEffect(() => {
    if (!DEBUG_COUNTS) return;
    console.groupCollapsed('[TodayPage] UI counts');
    console.table({
      visibleToday_length: visibleTodayTasks.length,
      visibleDueSoon_length: visibleDueSoonTasks.length,
      doneCount: completedTodayCount,
      totalCount: totalCurrentTasksCount
    });
    console.log('Source', {
      visibleTasks: 'visibleOverdueTasks + visibleTodayTasks',
      doneCount: 'completedTodayCount (ledger events for today)',
      totalCount: 'completedTodayCount + actionableTasks.length'
    });
    console.log('Collections', {
      pendingTasks: pendingTasks.length,
      overdueTasks: overdueTasks.length,
      dueSoonTasks: dueSoonTasks.length,
      todayTasks: todayTasks.length,
      inboxTasks: inboxTasks.length,
      nextTasks: nextTasks.length,
      backlogTasks: backlogTasks.length,
      completedTasks: completedTasks.length,
      missedTasks: missedTasks.length,
      visibleOverdueTasks: visibleOverdueTasks.length,
      visibleDueSoonTasks: visibleDueSoonTasks.length,
      completedTodayEntries: completedTodayEntries.length,
      filteredMissedTasks: filteredMissedTasks.length,
      filter
    });
    console.groupEnd();
  }, [
    completedTodayCount,
    totalCurrentTasksCount,
    visibleTodayTasks.length,
    visibleDueSoonTasks.length,
    pendingTasks.length,
    overdueTasks.length,
    dueSoonTasks.length,
    todayTasks.length,
    inboxTasks.length,
    nextTasks.length,
    backlogTasks.length,
    completedTasks.length,
    missedTasks.length,
    visibleOverdueTasks.length,
    completedTodayEntries.length,
    filteredMissedTasks.length,
    filter
  ]);

  const { showTaskNotice, onTaskSaved, noticeProps } = useTaskNotice(load, () => setCompletionFeedback(null));

  const logTask = async (task: Task, missed: boolean, occurredAt = Date.now()) => {
    setLoggingTaskId(task.id);
    try {
      const result = await logTaskEvent(task, missed ? 'TASK_MISSED' : 'TASK_DONE', occurredAt);
      if (!mountedRef.current) return result;
      if (result.applied) {
        showTaskNotice(null);
        setCompletionFeedback(null);
      }
      await load();
      if (!mountedRef.current) return result;
      if (!missed && result.applied) {
        emitElegantSound({ type: 'complete' });
        const completionReward = getCompletionRewardText(task);
        setCompletionFeedback({
          id: result.projectBonus?.eventId ?? result.event.id,
          taskId: task.id,
          completionEventId: result.event.id,
          message: result.projectBonus
            ? copy.completionFeedbackProject
            : copy.completionFeedbackTask(task.title),
          rewardMessage: completionReward ? copy.completionRewardUnlocked(completionReward) : undefined,
          xpDelta: result.projectBonus?.bonusXp ?? Math.max(0, result.event.deltaXp)
        });
        emitPetEvent({
          type: 'task-completed',
          taskTitle: task.title,
          xpDelta: result.projectBonus?.bonusXp ?? Math.max(0, result.event.deltaXp)
        });
      }
      return result;
    } catch (error) {
      if (!missed) {
        emitPetEvent({ type: 'operation-failed' });
      }
      await showAppAlert(
        missed ? copy.unableMarkMissed : copy.unableCompleteTask
      );
      if (mountedRef.current) await load();
    } finally {
      if (mountedRef.current) setLoggingTaskId(null);
    }
  };

  const triggerTaskCompletion = async (task: Task, origin?: { x: number; y: number }) => {
    if (completingRef.current || loggingTaskId) return;
    completingRef.current = true;
    setPlanningTaskId(null);
    setPendingTaskCompletion({
      taskId: task.id
    });
    // Commit immediately. Navigation may stop visuals, but cannot cancel this write.
    let result: Awaited<ReturnType<typeof logTask>>;
    try {
      result = await logTask(task, false);
    } finally {
      completingRef.current = false;
      if (mountedRef.current) setPendingTaskCompletion(null);
    }
    if (!mountedRef.current || !result?.applied) return;
    const xpDelta = Math.max(0, result.event.deltaXp);
    if (xpDelta > 0) {
      const fallbackOrigin = {
        x: typeof window !== 'undefined' ? window.innerWidth / 2 : 0,
        y: typeof window !== 'undefined' ? Math.round(window.innerHeight * 0.72) : 0
      };
      const nextFx: CompletionFloatFx = {
        id: `${task.id}-${Date.now()}`,
        xpDelta,
        originX: origin?.x ?? fallbackOrigin.x,
        originY: origin?.y ?? fallbackOrigin.y
      };
      setCompletionFloatFx(nextFx);
      if (completionFloatFxTimerRef.current !== null) {
        window.clearTimeout(completionFloatFxTimerRef.current);
      }
      completionFloatFxTimerRef.current = window.setTimeout(() => {
        setCompletionFloatFx((current) => (current?.id === nextFx.id ? null : current));
        completionFloatFxTimerRef.current = null;
      }, COMPLETION_FLOAT_FX_TIMEOUT_MS);
    }
    if (!prefersReducedMotion() && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(18);
    }
  };

  const openLogDateModal = (task: Task) => {
    setPlanningTaskId(null);
    setLogDateTask(task);
    setLogDateValue(toLocalInputValue(new Date()));
  };

  const confirmLogDate = async () => {
    if (!logDateTask) return;
    const occurredAt = parseLocalDateTime(logDateValue);
    if (!occurredAt || occurredAt.getTime() > Date.now()) {
      await showAppAlert(copy.invalidEventDate);
      return;
    }
    const task = logDateTask;
    await logTask(task, false, occurredAt.getTime());
    setLogDateTask(null);
  };

  const undoTask = async (entry: CompletedTodayEntry) => {
    const { task } = entry;
    setLoggingTaskId(task.id);
    try {
      await logTaskEvent(task, 'TASK_UNDO', Date.now(), { reversesEventId: entry.eventId });
      showTaskNotice(null);
      setCompletionFeedback(null);
      await load();
      emitElegantSound({ type: 'undo' });
    } catch (error) {
      await showAppAlert(copy.unableUndoTask);
      await load();
    } finally {
      setLoggingTaskId(null);
    }
  };

  const undoHistoryEntry = async (entry: CompletedHistoryEntry) => {
    const confirmed = await showAppConfirm({
      message: copy.removeHistoryConfirm,
      confirmLabel: copy.removeHistoryLabel,
      tone: 'danger'
    });
    if (!confirmed) return;
    setRemovingHistoryEventId(entry.eventId);
    try {
      await deleteEvent(entry.eventId);
      showTaskNotice(null);
      setCompletionFeedback(null);
      await load();
    } catch (error) {
      await showAppAlert(copy.unableRemoveHistory);
      await load();
    } finally {
      setRemovingHistoryEventId(null);
    }
  };

  const deleteTaskItem = async (task: Task) => {
    const scrollSnapshot = captureWindowScroll();
    const confirmed = await showAppConfirm({
      message: copy.deleteConfirm(task.title),
      confirmLabel: copy.deleteConfirmLabel,
      tone: 'danger'
    });
    if (!confirmed) {
      restoreWindowScroll(scrollSnapshot);
      return;
    }
    blurActiveElement();
    setDeletingTaskId(task.id);
    try {
      const undo = await deleteTask(task);
      showTaskNotice({ kind: 'deleted', undo });
      await load();
      emitElegantSound({ type: 'remove' });
    } catch (error) {
      await showAppAlert(error instanceof TaskConflictError ? copy.taskConflict : copy.failedDeleteTask);
      await load();
    } finally {
      setDeletingTaskId(null);
      restoreWindowScroll(scrollSnapshot);
    }
  };

  const saveTaskFields = async (task: Task, changes: TaskChanges, failure: string) => {
    const optimistic = { ...task, ...changes };
    setTasks((prev) => prev.map((item) => item.id === task.id ? optimistic : item));
    try {
      const { saved: [saved], undo } = await updateTaskFields([{ expected: task, changes }]);
      showTaskNotice({ kind: changes.bucket ? 'moved' : changes.checklist ? 'checklist' : 'progress', undo });
      // A second input event may already have queued another optimistic change.
      setTasks((prev) => prev.map((item) => item === optimistic ? saved : item));
    } catch (error) {
      await showAppAlert(error instanceof TaskConflictError ? copy.taskConflict : failure);
      await load();
    }
  };

  const updateTaskProgress = async (task: Task, value: number) => {
    const normalized = normalizeProgressValue(value);
    const current = normalizeProgressValue(task.progressValue ?? 0);
    if (normalized === current) return;
    await saveTaskFields(task, { progressEnabled: true, progressValue: normalized }, copy.failedUpdateProgress);
  };

  const toggleChecklistItem = async (task: Task, itemId: string) => {
    const checklist = Array.isArray(task.checklist) ? task.checklist : [];
    const target = checklist.find((item) => item.id === itemId);
    if (!target) return;
    const nextChecklist = checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    await saveTaskFields(task, { checklist: nextChecklist }, copy.failedUpdateChecklist);
  };

  const downloadCalendar = (task: Task, due: Date) => {
    const uid = generateId();
    const summary = escapeIcsText(task.title);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TaskMan//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${toIcsUtc(new Date())}`,
      `DTSTART:${toIcsLocal(due)}`,
      `SUMMARY:${summary}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${summary}`,
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR'
    ];
    const ics = `${lines.join('\r\n')}\r\n`;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${toSafeFileName(task.title)}.ics`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const addToCalendar = (task: Task) => {
    setCalendarTask(task);
    setCalendarValue(toLocalInputValue(new Date()));
  };

  const confirmCalendar = () => {
    if (!calendarTask) return;
    const due = parseLocalDateTime(calendarValue);
    if (!due) {
      void showAppAlert(copy.invalidEventDate);
      return;
    }
    downloadCalendar(calendarTask, due);
    setCalendarTask(null);
  };

  const canUseManualReorder = sortMode === 'manual' && !hasSearchOrFilters;

  const reorderTasksInScope = async (
    scopeTasks: Task[],
    sourceId: string,
    targetId: string,
    nextSourceBucket?: TaskBucket
  ) => {
    if (!canUseManualReorder || reorderInFlight.current) return;
    const updates = buildTaskReorder(scopeTasks, sourceId, targetId, nextSourceBucket);
    if (updates.length === 0) return;
    reorderInFlight.current = true;
    setDraggingTaskId(null);
    setDragOverTaskId(null);

    try {
      const { saved, undo } = await updateTaskFields(updates);
      const byId = new Map(saved.map(task => [task.id, task]));
      setTasks(prev => prev.map(task => byId.get(task.id) ?? task));
      showTaskNotice({ kind: 'reordered', undo });
    } catch (error) {
      await showAppAlert(error instanceof TaskConflictError ? copy.taskConflict : copy.failedReorderTasks);
      await load();
    } finally {
      reorderInFlight.current = false;
    }
  };

  const handleDragStart = (event: DragEvent<HTMLElement>, taskId: string) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', taskId);
    setDraggingTaskId(taskId);
  };

  const handleDragOver = (
    scopeTasks: Task[],
    event: DragEvent<HTMLDivElement>,
    taskId: string
  ) => {
    if (!draggingTaskId) return;
    if (draggingTaskId === taskId) return;
    if (!scopeTasks.some((task) => task.id === taskId)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDragOverTaskId(taskId);
  };

  const handleDrop = async (
    scopeTasks: Task[],
    event: DragEvent<HTMLDivElement>,
    taskId: string,
    nextSourceBucket?: TaskBucket
  ) => {
    event.preventDefault();
    const sourceId = draggingTaskId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId || sourceId === taskId) {
      setDragOverTaskId(null);
      return;
    }
    await reorderTasksInScope(scopeTasks, sourceId, taskId, nextSourceBucket);
  };

  const handleDragEnd = () => {
    setDraggingTaskId(null);
    setDragOverTaskId(null);
  };

  const editTask = (task: Task) => {
    setEditingTask(task);
  };

  const isTaskExpanded = (task: Task) => {
    const hasChecklist = Array.isArray(task.checklist) && task.checklist.length > 0;
    return hasChecklist ? Boolean(expandedChecklistIds[task.id]) : expandedTaskId === task.id;
  };

  const setTaskExpanded = (task: Task, expanded: boolean) => {
    const hasChecklist = Array.isArray(task.checklist) && task.checklist.length > 0;
    if (hasChecklist) {
      setExpandedChecklistIds((prev) => ({
        ...prev,
        [task.id]: expanded
      }));
      return;
    }
    setExpandedTaskId(expanded ? task.id : null);
  };

  const openQueueTab = (queue: TodayQueueTab) => {
    setActiveQueue(queue);
  };

  const openTaskPlanning = (task: Task) => {
    setPlanningTaskId((prev) => (prev === task.id ? null : task.id));
    setTaskExpanded(task, true);
  };

  const toggleTaskDetails = (task: Task) => {
    setPlanningTaskId((prev) => (prev === task.id ? null : prev));
    const nextExpanded = !isTaskExpanded(task);
    setTaskExpanded(task, nextExpanded);
  };

  const moveTaskToBucket = async (task: Task, bucket: TaskBucket) => {
    if (task.bucket === bucket) {
      setPlanningTaskId(null);
      return;
    }
    setPlanningTaskId(null);
    await saveTaskFields(task, { bucket }, copy.unableMoveTask);
  };

  const toggleExpandedTask = (taskId: string) => {
    setExpandedTaskId((prev) => (prev === taskId ? null : taskId));
  };

  const currentQueueTasks =
    activeQueue === 'inbox'
      ? visibleInboxTasks
      : activeQueue === 'next'
      ? visibleNextTasks
      : visibleBacklogTasks;
  const reorderScopeTasks = activeQueue === 'today' ? visibleTodayTasks : currentQueueTasks;
  const moveTargets = useMemo(
    () => getTaskMoveTargets(canUseManualReorder ? reorderScopeTasks : []),
    [canUseManualReorder, reorderScopeTasks]
  );
  const moveTaskInQueue = async (task: Task, direction: keyof TaskMoveTargets) => {
    const targetId = moveTargets.get(task.id)?.[direction];
    if (targetId) await reorderTasksInScope(reorderScopeTasks, task.id, targetId);
  };

  const renderExecutionCard = (
    task: Task,
    queue: TodayQueueTab,
    displayPosition: number,
    overdue = false
  ) => {
    const sourceReorderBucket = queue === 'today' ? 'today' : undefined;
    const targets = !overdue && queue === activeQueue ? moveTargets.get(task.id) : undefined;

    return (
      <ExecutionTaskCard
        key={`${queue}-${task.id}`}
        task={task}
        query={normalizedSearchQuery}
        queue={queue}
        projectLabel={task.projectId ? projectsById.get(task.projectId)?.title : undefined}
        displayPosition={displayPosition}
        overdue={overdue}
        streak={dailyTaskStreakById.get(task.id)}
        expanded={isTaskExpanded(task)}
        planning={planningTaskId === task.id}
        completing={pendingTaskCompletion?.taskId === task.id}
        quotaStatus={quotaStatusByTaskId.get(task.id)}
        busy={
          loggingTaskId === task.id ||
          deletingTaskId === task.id ||
          pendingTaskCompletion?.taskId === task.id
        }
        deleting={deletingTaskId === task.id}
        onComplete={(nextTask, origin) => {
          triggerTaskCompletion(nextTask, origin);
        }}
        onPlan={openTaskPlanning}
        onToggleDetails={toggleTaskDetails}
        onMoveToBucket={(nextTask, bucket) => {
          void moveTaskToBucket(nextTask, bucket);
        }}
        onEdit={editTask}
        onDelete={(nextTask) => {
          void deleteTaskItem(nextTask);
        }}
        onSkip={(nextTask) => {
          setPlanningTaskId(null);
          void logTask(nextTask, true);
        }}
        onLogAtDate={openLogDateModal}
        onAddToCalendar={addToCalendar}
        onFocusTask={focus.open}
        onProgressChange={(nextTask, value) => {
          void updateTaskProgress(nextTask, value);
        }}
        onChecklistItemToggle={(nextTask, itemId) => {
          void toggleChecklistItem(nextTask, itemId);
        }}
        moveTargets={targets}
        onReorder={moveTaskInQueue}
        onDragStart={handleDragStart}
        onDragOver={(event, taskId) => {
          handleDragOver(reorderScopeTasks, event, taskId);
        }}
        onDrop={(event, taskId) => {
          void handleDrop(reorderScopeTasks, event, taskId, sourceReorderBucket);
        }}
        onDragEnd={handleDragEnd}
        dragEnabled={Boolean(targets)}
        dragging={draggingTaskId === task.id}
        dragOver={dragOverTaskId === task.id && draggingTaskId !== task.id}
      />
    );
  };

  const queueTabsSection = (
    <section className="tm-queue-tabs" aria-label={copy.queueAria}>
      {TODAY_QUEUE_TABS.map((queue) => (
        <button
          key={queue}
          type="button"
          onClick={() => openQueueTab(queue)}
          className={`tm-queue-tab ${activeQueue === queue ? 'tm-queue-tab-active' : ''}`}
          aria-pressed={activeQueue === queue}
        >
          <span>{copy.queueLabels[queue]}</span>
          <span className="tm-queue-tab-count">{queueCounts[queue]}</span>
        </button>
      ))}
    </section>
  );

  const todayLoopTotalCount = todayOverviewStats.progressTotalCount;
  const dayProgressPercent = todayOverviewStats.progressPercent;
  const dayProgressAsset =
    dayProgressPercent <= 25
      ? dayRing25
      : dayProgressPercent <= 50
      ? dayRing50
      : dayRing75;
  const completedTodaySection =
    activeQueue === 'today' ? (
      <CompletedTodaySection
        entries={visibleCompletedTodayEntries}
        historyEntries={visibleCompletedHistoryEntries}
        historyTotalCount={filteredCompletedHistoryEntries.length}
        totalCount={completedTodayCount}
        expanded={showCompletedToday}
        historyExpanded={showCompletedHistory}
        onToggle={() => setShowCompletedToday((prev) => !prev)}
        onToggleHistory={() => setShowCompletedHistory((prev) => !prev)}
        onUndo={(entry) => {
          void undoTask(entry);
        }}
        onUndoHistory={(entry) => {
          void undoHistoryEntry(entry);
        }}
        busyTaskId={loggingTaskId}
        busyHistoryEventId={removingHistoryEventId}
        taskStreakById={dailyTaskStreakById}
        emptyStateText={
          hasSearchOrFilters
            ? copy.noCompletedByFilter
            : copy.noCompletedToday
        }
      />
    ) : null;

  const [positionedOverdueTasks, positionedDueSoonTasks, positionedTodayTasks] =
    enumerateDisplayGroups([visibleOverdueTasks, visibleDueSoonTasks, visibleTodayTasks]);
  const [positionedCurrentQueueTasks] = enumerateDisplayGroups([currentQueueTasks]);
  const searchTaskGroups = [
    {
      key: 'overdue',
      title: copy.overdue,
      count: visibleOverdueTasks.length,
      tasks: visibleOverdueTasks,
      queue: 'today' as TodayQueueTab,
      overdue: true,
      toneClassName: 'text-rose-200'
    },
    {
      key: 'due-soon',
      title: copy.dueSoonTitle,
      count: visibleDueSoonTasks.length,
      tasks: visibleDueSoonTasks,
      queue: 'today' as TodayQueueTab,
      overdue: false
    },
    {
      key: 'today',
      title: copy.queueLabels.today,
      count: visibleTodayTasks.length,
      tasks: visibleTodayTasks,
      queue: 'today' as TodayQueueTab,
      overdue: false
    },
    {
      key: 'inbox',
      title: copy.queueLabels.inbox,
      count: visibleInboxTasks.length,
      tasks: visibleInboxTasks,
      queue: 'inbox' as TodayQueueTab,
      overdue: false
    },
    {
      key: 'next',
      title: copy.queueLabels.next,
      count: visibleNextTasks.length,
      tasks: visibleNextTasks,
      queue: 'next' as TodayQueueTab,
      overdue: false
    },
    {
      key: 'backlog',
      title: copy.queueLabels.backlog,
      count: visibleBacklogTasks.length,
      tasks: visibleBacklogTasks,
      queue: 'backlog' as TodayQueueTab,
      overdue: false
    }
  ].filter((group) => group.count > 0);
  const positionedSearchTaskGroups = enumerateDisplayGroups(
    searchTaskGroups.map((group) => group.tasks)
  );
  const searchTaskResultCount = searchTaskGroups.reduce((total, group) => total + group.count, 0);
  const completedSearchResultCount =
    visibleCompletedTodayEntries.length + filteredCompletedHistoryEntries.length;
  const globalSearchResultCount =
    searchTaskResultCount + completedSearchResultCount + noteSearchResults.length + skillSearchResults.length;

  const systemTaskTotalCount = actionableTasks.length;
  const secondaryQueueSummary = `${copy.dueSoon} ${statsDueSoonCount} · ${copy.total} ${systemTaskTotalCount} · ${copy.queueSystemLabels.inbox} ${statsInboxCount} · ${copy.queueSystemLabels.next} ${nextTasks.length} · ${copy.queueSystemLabels.backlog} ${backlogTasks.length}`;

  const studioVisibleTasks = activeQueue === 'today'
    ? [...visibleOverdueTasks, ...visibleDueSoonTasks, ...visibleTodayTasks]
    : currentQueueTasks;
  const studioBinding = studio3dEnabled ? buildStudioMainBinding({
    dateLabel: formatTodayHeroDate(locale),
    activeQueue,
    queueLabels: copy.queueLabels,
    periodicityLabels: copy.periodicityLabels,
    queueCounts,
    overview: todayOverviewStats,
    completedTodayCount,
    dailyXp,
    xpBalance: statsXpBalance,
    visibleTasks: searchActive ? searchTaskGroups.flatMap((group) => group.tasks) : studioVisibleTasks,
    completedToday: visibleCompletedTodayEntries,
    completedHistory: visibleCompletedHistoryEntries,
    remainingDayTasks: [...overdueTasks, ...todayTasks],
    projectsById,
    nextReward,
    pendingTaskId: pendingTaskCompletion?.taskId,
    loggingTaskId,
    deletingTaskId,
    undoEventId: studioUndoEventId ?? removingHistoryEventId,
    selectedTaskId: editingTask?.id,
    loading
  }) : null;
  const openStudioGlobalSearch = () => {
    // Keep all of main's notes, skills and completed-history search results.
    // This is an explicit handoff, never a mode switch while the user types.
    setStudioReady(false);
    setStudioNativeMode('search');
  };
  const openStudioNativeTasks = () => {
    // Reuse the complete native task workspace: checklist/progress, planning,
    // ordering, dates, missed/delete actions and chronological history.
    setShowCompletedToday(true);
    setShowCompletedHistory(true);
    setStudioReady(false);
    setStudioNativeMode('tasks');
  };
  const studioUndoDisabled = loading || Boolean(pendingTaskCompletion || loggingTaskId
    || deletingTaskId || removingHistoryEventId || studioUndoEventId);
  const undoCompletion = async (taskId: string, eventId: string) => {
    if (studioUndoDisabled || completingRef.current || studioUndoRef.current) return;
    const resolved = resolveStudioUndoEntry(taskId, eventId, completedTodayEntries, completedHistoryEntries);
    if (!resolved) return;
    // Lock before the first await, including the existing history confirmation.
    // Never fall back to an inferred/latest event if a receipt has gone stale.
    studioUndoRef.current = eventId;
    setStudioUndoEventId(eventId);
    setCompletionFeedback((current) => current?.completionEventId === eventId ? null : current);
    try {
      if (resolved.kind === 'today') await undoTask(resolved.entry);
      else await undoHistoryEntry(resolved.entry);
    } finally {
      studioUndoRef.current = null;
      if (mountedRef.current) setStudioUndoEventId(null);
    }
  };
  const studioFeedback = studio3dEnabled && completionFeedback ? {
    ...completionFeedback,
    message: [completionFeedback.message, completionFeedback.rewardMessage].filter(Boolean).join(' · '),
    canUndo: Boolean(resolveStudioUndoEntry(completionFeedback.taskId, completionFeedback.completionEventId,
      completedTodayEntries, completedHistoryEntries)),
    undoPending: studioUndoEventId === completionFeedback.completionEventId,
    undoDisabled: studioUndoDisabled
  } : null;
  const studioMenuTask = studioTaskMenu ? tasks.find((task) => task.id === studioTaskMenu.taskId) : undefined;
  const studioDetailsTask = studioTaskDetails ? tasks.find((task) => task.id === studioTaskDetails.taskId) : undefined;
  const studioMenuTaskVisible = !studioTaskMenu || (studioTaskMenu.completed
    ? [...(studioBinding?.completedTasks ?? []), ...(studioBinding?.completedHistoryTasks ?? [])]
    : studioBinding?.tasks ?? []).some((task) => task.id === studioTaskMenu.taskId);
  useEffect(() => {
    if (!studioMenuTaskVisible) setStudioTaskMenu(null);
  }, [studioMenuTaskVisible]);
  const studioMenuCanSkip = Boolean(studioTaskMenu && studioMenuTask && canStudioTaskMenuSkip(
    studioMenuTask.id, studioTaskMenu.completed, [...overdueTasks, ...dueSoonTasks, ...todayTasks]
  ));
  const runStudioTaskOperation = (operation: () => Promise<unknown>) => {
    // Includes confirmation time, before the existing service's busy ID is set.
    if (studioTaskOperationRef.current || completingRef.current || studioUndoRef.current) return;
    studioTaskOperationRef.current = true;
    setStudioTaskOperation(true);
    void operation().catch(async () => {
      await showAppAlert(locale === 'ru' ? 'Не удалось выполнить действие с задачей.' : 'Could not complete the task action.');
    }).finally(() => {
      studioTaskOperationRef.current = false;
      if (mountedRef.current) setStudioTaskOperation(false);
    });
  };
  const studioMenuHandlers: TaskMenuHandlers<Task> = {
    focus: focus.open,
    details: (task) => setStudioTaskDetails({ taskId: task.id, planning: false }),
    plan: (task) => setStudioTaskDetails({ taskId: task.id, planning: true }),
    'log-date': openLogDateModal,
    calendar: addToCalendar,
    edit: editTask,
    up: (task) => runStudioTaskOperation(() => moveTaskInQueue(task, 'up')),
    down: (task) => runStudioTaskOperation(() => moveTaskInQueue(task, 'down')),
    skip: (task) => {
      if (!studioMenuCanSkip) return;
      setPlanningTaskId(null);
      runStudioTaskOperation(() => logTask(task, true));
    },
    delete: (task) => runStudioTaskOperation(() => deleteTaskItem(task))
  };
  const handleStudioAction = (action: Retro3DAction) => {
    if (studioInteractionBlocked || studioTaskOperationRef.current) return;
    switch (action.type) {
      case 'navigate': onNavigate?.(action.route); return;
      case 'set-queue': openQueueTab(action.queue); return;
      case 'create-task': setAdding(true); return;
      case 'open-rewards': onOpenRewards?.(); return;
      case 'open-next': openQueueTab('next'); return;
      case 'open-filters': openStudioGlobalSearch(); setSortOpen(true); return;
      case 'undo-completion': void undoCompletion(action.taskId, action.eventId); return;
      case 'open-task-menu': {
        const selected = tasks.find((task) => task.id === action.taskId && !task.archived);
        if (!selected || loading || studioUndoDisabled) return;
        // A raycast button has no DOM focus target; give modal focus restoration
        // a stable visible scene container without stealing companion-button focus.
        if (document.activeElement === document.body || document.activeElement instanceof HTMLCanvasElement) {
          document.querySelector<HTMLElement>('.tm-studio-scroll')?.focus({ preventScroll: true });
        }
        setStudioTaskMenu({ taskId: selected.id, pointer: action.pointer, completed: Boolean(action.completed) });
        return;
      }
      case 'edit-task':
      case 'select-task': {
        const selected = tasks.find((task) => task.id === action.taskId);
        // The current native editor retains comments, checklist, reward,
        // schedules and all other new main fields; there is no second editor.
        if (selected) editTask(selected);
        return;
      }
      case 'complete-task': {
        const selected = tasks.find((task) => task.id === action.taskId);
        if (selected && !loading && !studioUndoRef.current && !removingHistoryEventId && deletingTaskId !== selected.id) {
          void triggerTaskCompletion(selected, { x: action.pointer.clientX, y: action.pointer.clientY });
        }
      }
    }
  };

  const topSummarySection = (
    <section
      key={`summary-${completionFeedback?.id ?? 'idle'}`}
      className="tm-today-summary-layout"
    >
      <section
        className={`tm-panel-soft tm-summary-panel tm-today-day-card${
          completionFeedback ? ' tm-summary-panel-active' : ''
        }${!elegantProgressRingEnabled ? ' tm-today-day-card-ring-hidden' : ''}`}
        data-hand-asset-id="today-day-card"
      >
        <header className="tm-elegant-today-context">
          <div className="tm-elegant-today-context-copy">
            <p className="tm-elegant-today-context-date">{formatTodayHeroDate(locale)}</p>
            <h1>{copy.elegant.todayTitle}</h1>
          </div>
          <div className="tm-elegant-today-context-meta">
            <p className="tm-elegant-day-card-label">{copy.elegant.dayPlan}</p>
            {!elegantProgressRingEnabled ? (
              <div
                className="tm-elegant-today-inline-progress"
                role="progressbar"
                aria-label={copy.dayProgress.aria}
                aria-valuenow={dayProgressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={copy.elegant.dayProgressAria(
                  completedTodayCount,
                  todayLoopTotalCount,
                  dayProgressPercent,
                  statsRemainingCount,
                  statsOverdueCount
                )}
              >
                <span className="tm-elegant-today-inline-count">
                  <span>{copy.elegant.completed}</span>
                  <strong>
                    {completedTodayCount}
                    <small>/{todayLoopTotalCount}</small>
                  </strong>
                </span>
                <span className="tm-elegant-today-inline-percent">
                  {copy.elegant.dayPercent(dayProgressPercent)}
                </span>
              </div>
            ) : null}
          </div>
        </header>
        <div className="tm-today-summary-header">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tm-title">{copy.dayTitle}</h2>
          </div>
        </div>
        <TodayDayProgressBar
          completed={completedTodayCount}
          total={todayLoopTotalCount}
          remaining={statsRemainingCount}
          overdue={statsOverdueCount}
          labels={copy.dayProgress}
        />
        {elegantProgressRingEnabled ? (
          <div className="tm-elegant-day-progress-only">
            <div className="tm-today-day-progress-stage">
              <div
                className={`tm-today-day-progress-ring ${
                  dayProgressPercent > 0 ? 'tm-today-day-progress-ring-active' : ''
                }`}
                role="progressbar"
                aria-label={copy.dayProgress.aria}
                aria-valuenow={dayProgressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuetext={copy.elegant.dayProgressAria(
                  completedTodayCount,
                  todayLoopTotalCount,
                  dayProgressPercent,
                  statsRemainingCount,
                  statsOverdueCount
                )}
                style={
                  {
                    '--tm-day-progress-angle': `${dayProgressPercent * 3.6}deg`,
                    '--tm-day-progress-percent': `${dayProgressPercent}%`,
                    '--tm-day-progress-start-soft-stop': `${Math.min(dayProgressPercent * 0.18, 0.6)}%`,
                    '--tm-day-progress-start-mid-stop': `${Math.min(dayProgressPercent * 0.4, 1.4)}%`,
                    '--tm-day-progress-start-solid-stop': `${Math.min(dayProgressPercent * 0.68, 2.4)}%`,
                    '--tm-day-progress-soft-stop': `${Math.max(dayProgressPercent - 9, 0)}%`,
                    '--tm-day-progress-mid-stop': `${Math.max(dayProgressPercent - 5, 0)}%`,
                    '--tm-day-progress-fade-stop': `${Math.max(dayProgressPercent - 2.5, 0)}%`,
                    '--tm-day-progress-fade-soft-stop': `${Math.max(dayProgressPercent - 0.8, 0)}%`,
                    '--tm-day-progress-glow-start': `${Math.max(dayProgressPercent - 12, 0)}%`,
                    '--tm-day-progress-glow-mid': `${Math.max(dayProgressPercent - 4, 0)}%`,
                    '--tm-day-progress-glow-tail': `${Math.min(dayProgressPercent + 3, 100)}%`,
                    '--tm-day-progress-glow-wide': `${Math.min(dayProgressPercent + 9, 100)}%`,
                    '--tm-day-progress-glow-end': `${Math.min(dayProgressPercent + 15, 100)}%`
                  } as CSSProperties
                }
              >
                <img
                  src={dayRing25}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="tm-today-day-progress-asset tm-today-day-progress-track"
                />
                <span className="tm-elegant-dial-track" aria-hidden="true" />
                <span className="tm-elegant-dial-glow" aria-hidden="true" />
                <span className="tm-today-day-progress-live-arc" aria-hidden="true" />
                <span className="tm-elegant-dial-sparks" aria-hidden="true" />
                <img
                  key={dayProgressAsset}
                  src={dayProgressAsset}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="tm-today-day-progress-asset tm-today-day-progress-art"
                />
                {dayProgressPercent > 75 ? (
                  <span
                    className="tm-today-day-progress-asset tm-today-day-progress-art tm-today-day-progress-overflow-art"
                    aria-hidden="true"
                  >
                    <img
                      src={dayRing75}
                      alt=""
                      draggable={false}
                      className="tm-today-day-progress-overflow-asset"
                    />
                  </span>
                ) : null}
                <span className="tm-instrument-dial-needle" aria-hidden="true">
                  <span className="tm-instrument-dial-needle-blade" />
                  <span className="tm-instrument-dial-needle-counterweight" />
                  <span className="tm-instrument-dial-needle-hub" />
                </span>
                <span className="tm-today-day-progress-content">
                  <span className="tm-today-day-progress-caption">{copy.elegant.completed}</span>
                  <span className="tm-today-day-progress-value">
                    <strong>{completedTodayCount}</strong>
                    <span>/{todayLoopTotalCount}</span>
                  </span>
                  <span className="tm-today-day-progress-percent">
                    {copy.elegant.dayPercent(dayProgressPercent)}
                  </span>
                </span>
              </div>
            </div>
          </div>
        ) : null}
        <div className="tm-today-mini-metrics">
          <div className="tm-today-mini-metric tm-today-mini-metric-done">
            <p className="tm-today-mini-label">{copy.done}</p>
            <p className="tm-today-mini-value">{completedTodayCount}</p>
          </div>
          <div className="tm-today-mini-metric">
            <p className="tm-today-mini-label">{copy.remaining}</p>
            <p className="tm-today-mini-value">{statsRemainingCount}</p>
          </div>
          <div className={`tm-today-mini-metric ${statsOverdueCount > 0 ? 'tm-today-mini-metric-overdue' : ''}`}>
            <p className="tm-today-mini-label">{copy.overdue}</p>
            <p className="tm-today-mini-value">{statsOverdueCount}</p>
          </div>
        </div>
        <p className="tm-today-secondary-line">{secondaryQueueSummary}</p>
      </section>
      <TodayRewardStrip
        xp={statsXpBalance}
        nextReward={nextReward}
        emptyReason={nextReward || !rewards.length ? 'none' :
          [...rewardStatuses.values()].some(status => status.state === 'cooldown-active') ? 'cooldown' : 'claimed'}
        highlighted={Boolean(completionFeedback)}
        onOpenRewards={onOpenRewards}
      />
    </section>
  );

  const todayList = (
    <QueueSection title={copy.todayTitle} count={visibleTodayTasks.length}>
      <div className="tm-task-list-grid">
        <TaskListBatch key={filter} items={positionedTodayTasks}>
          {({ item: task, position }) => renderExecutionCard(task, 'today', position)}
        </TaskListBatch>
      </div>
    </QueueSection>
  );
  const quickTask = <QuickTask key="quick" bucket={activeQueue} label={copy.queueLabels[activeQueue]}
    firstRun={firstRun} onSaved={onTaskSaved} />;
  const dayPlanActions = <DayPlanActions tasks={sortedTasks} events={ledgerEvents}
    disabled={loading || loadError} themeClassName={getPortalThemeClassName()} />;

  return (
    <div className="tm-today-page tm-studio3d-today-host min-h-screen"
      data-studio3d-ready={studioVisible ? 'true' : undefined}>
      {studio3dEnabled && studioBinding && !studioNativeMode && !loadError
        && studioCapability.checked && studioCapability.supported ? (
        <section className="tm-studio3d-today-stage" aria-label={locale === 'ru' ? 'Трёхмерный рабочий стол' : '3D workspace'}
          aria-hidden={!studioVisible}>
          <Retro3DLazyBoundary resetKey={STUDIO_MAIN_MODEL_URL} onError={() => {
            setStudioReady(false);
            setStudioRuntimeReason('model-load-error');
            setStudioNativeMode('runtime');
          }}>
            <Suspense fallback={<img className="tm-studio3d-suspense-poster" src={STUDIO_MAIN_POSTER_URL} alt="" aria-hidden="true" />}>
              <StudioTodayCanvas
                modelUrl={STUDIO_MAIN_MODEL_URL}
                binding={studioBinding}
                onAction={handleStudioAction}
                completionFeedback={studioFeedback}
                interactionBlocked={studioInteractionBlocked}
                realisticLighting={studioRealisticLighting}
                completionLiquidEnabled={studioCompletionLiquid}
                fallbackImageUrl={STUDIO_MAIN_POSTER_URL}
                fallbackImageAlt=""
                decoderConfig={STUDIO_MAIN_DECODERS}
                capabilityReport={studioCapability}
                accessibilityMode="companion"
                taskTools={<>{quickTask}{dayPlanActions}</>}
                taskControls={{ searchQuery, filter, sort: sortMode,
                  onSearchChange: setSearchQuery, onFilterChange: setFilter, onSortChange: setSortMode,
                  onOpenGlobalSearch: openStudioGlobalSearch, onOpenNativeTasks: openStudioNativeTasks }}
                onReady={() => setStudioReady(true)}
                onStatusChange={(status) => {
                  setStudioReady(status.mode === 'ready');
                  if (status.mode === 'fallback') {
                    if (status.reason === 'manual') {
                      setStudioNativeMode('manual');
                    } else {
                      setStudioRuntimeReason(status.reason);
                      setStudioNativeMode('runtime');
                    }
                  }
                }}
                onLightweightRequested={() => {
                  setStudioReady(false);
                  setStudioNativeMode('manual');
                }}
              />
            </Suspense>
          </Retro3DLazyBoundary>
        </section>
      ) : null}
      <div ref={studioDomRef} aria-hidden={studioVisible ? true : undefined}
        className="tm-today-content tm-today-shell tm-studio3d-today-dom max-w-5xl mx-auto px-2 pt-1 pb-1">
        {studio3dEnabled && !studioVisible ? (
          studioNativeMode === 'manual' || studioNativeMode === 'search' || studioNativeMode === 'tasks' ? (
            <section className="tm-studio3d-native-note tm-panel-soft p-3 mb-3"
              data-studio-native-handoff tabIndex={-1}>
              {studioCapability.checked && !studioCapability.supported ? (
                <img src={STUDIO_MAIN_POSTER_URL}
                  alt={locale === 'ru' ? 'Предпросмотр рабочего стола Studio 3D' : 'Studio 3D workspace preview'} />
              ) : null}
              <p role="status">{studioNativeMode === 'search'
                ? (locale === 'ru' ? 'Поиск по всем задачам, заметкам и навыкам.' : 'Search across all tasks, notes and skills.')
                : studioNativeMode === 'tasks'
                ? (locale === 'ru' ? 'Обычный список: все действия с задачами и история. Очередь, поиск и фильтры сохранены.' : 'Original task list: all task actions and history. Queue, search and filters are preserved.')
                : (locale === 'ru' ? 'Лёгкий интерфейс включён. Все данные и действия доступны.' : 'Lightweight view is on. All data and actions remain available.')}</p>
              {studioCapability.supported ? <button type="button" className="tm-button tm-button-ghost mt-2"
                onClick={() => { if (studioNativeMode !== 'tasks') setSearchQuery(''); setStudioReady(false); setStudioNativeMode(null); }}>
                {searchActive && studioNativeMode !== 'tasks'
                  ? (locale === 'ru' ? 'Очистить поиск и вернуться в 3D' : 'Clear search and return to 3D')
                  : (locale === 'ru' ? 'Вернуться в 3D' : 'Return to 3D')}
              </button> : null}
            </section>
          ) : (
            <StudioStartupFallback
              capability={studioCapability}
              runtimeReason={studioNativeMode === 'runtime' ? studioRuntimeReason ?? 'model-load-error' : null}
              posterUrl={STUDIO_MAIN_POSTER_URL}
              onRetryCapability={() => setStudioCapabilityRetryKey((key) => key + 1)}
              onReload={() => window.location.reload()}
              onAllowData={allowStudioData}
            />
          )
        ) : null}
        <div className="tm-frame tm-reveal tm-today-quest-log space-y-4 px-2 pt-1 pb-2">
          {showFirstTask && <section className="tm-today-main-flow">{todayList}</section>}
          {!firstRun && (!loading || tasks.length > 0) && topSummarySection}

          <TodayTaskWorkspace horizontal={instrumentHorizontalLayout}>

          <section className="tm-panel tm-today-toolbar p-4 space-y-3">
            {firstRun && (
              <header className="space-y-2">
                <h1 className="tm-title text-xl font-semibold">{copy.firstTaskTitle}</h1>
                <p className="text-sm">{copy.firstTaskHint}</p>
              </header>
            )}
            {firstRun && quickTask}
            {firstRun && <p className="text-xs text-amber-200/80">{copy.localDataHint}</p>}
            <div className="tm-today-action-row">
              <div className="relative z-40 self-start" ref={sortMenuRef}>
                <button
                  onClick={() => setSortOpen((prev) => !prev)}
                  className="tm-button tm-button-ghost tm-today-action-button tm-today-filter-button"
                  aria-haspopup="true"
                  aria-expanded={sortOpen}
                >
                  {copy.filters}
                </button>
                {sortOpen ? (
                  <div className="absolute left-0 top-full mt-2 tm-panel p-3 z-50 w-72 max-w-[calc(100vw-2.5rem)] space-y-3 sm:left-auto sm:right-0">
                    <div className="space-y-2">
                      <label htmlFor="task-sort" className="text-xs tm-label">
                        {copy.sort}
                      </label>
                      <select
                        id="task-sort"
                        value={sortMode}
                        onChange={(event) => setSortMode(event.target.value as TaskSort)}
                        className="tm-select text-sm"
                      >
                        {TASK_SORTS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {copy.sortLabels[option.value]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label htmlFor="task-filter" className="text-xs tm-label">
                        {copy.periodicity}
                      </label>
                      <select
                        id="task-filter"
                        value={filter}
                        onChange={(event) => setFilter(event.target.value as TaskFilter)}
                        className="tm-select text-sm"
                      >
                        {TASK_FILTERS.map((queueFilter) => (
                          <option key={queueFilter} value={queueFilter}>
                            {queueFilter === 'all' ? copy.allFilter : copy.periodicityLabels[queueFilter]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="tm-today-search">
                <label htmlFor="task-search-inline" className="sr-only">
                  {copy.search}
                </label>
                <input
                  id="task-search-inline"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="tm-input tm-today-search-input text-sm"
                  placeholder={copy.searchPlaceholder}
                />
                {searchActive ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="tm-today-search-clear"
                    aria-label={copy.clearSearch}
                  >
                    ×
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="tm-button tm-button-primary tm-today-action-button tm-today-add-task"
              >
                {copy.addTask}
              </button>
            </div>
            {!firstRun && quickTask}
            {focus.task && focus.session && <TaskFocus
              task={focus.task} session={focus.session} expanded={focus.expanded} studio={studioVisible}
              busy={studioUndoDisabled} onChange={focus.update} onCollapse={focus.collapse}
              onExpand={() => void focus.open(focus.task)}
              onDone={() => void triggerTaskCompletion(focus.task)}>
              <ExecutionTaskDetails task={focus.task} planning={false} busy={studioUndoDisabled} showProgress
                onMoveToBucket={moveTaskToBucket}
                onProgressChange={updateTaskProgress}
                onChecklistItemToggle={toggleChecklistItem} />
            </TaskFocus>}
            {dayPlanActions}
            {hasSearchOrFilters && <div className="flex flex-wrap gap-2">
              {searchActive ? (
                <span className="tm-pill tm-chip tm-chip-muted">{copy.searchPill(searchQuery.trim())}</span>
              ) : null}
              {filtersActive ? (
                <span className="tm-pill tm-chip tm-chip-muted">{copy.filterPill(copy.periodicityLabels[filter])}</span>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilter('all');
                }}
                className="tm-button tm-button-ghost tm-button-sm"
              >
                {copy.reset}
              </button>
            </div>}
          </section>

          {searchActive ? null : queueTabsSection}

          {loading ? (
            <section className="tm-panel p-4">
              <p className="text-amber-200/80">{copy.loading}</p>
            </section>
          ) : loadError ? (
            <section className="tm-panel p-4" role="alert">
              <p>{locale === 'ru' ? 'Не удалось прочитать данные. Повторите загрузку.' : 'Unable to read saved data. Please retry.'}</p>
              <button type="button" className="tm-button mt-3" onClick={() => void load()}>
                {locale === 'ru' ? 'Повторить' : 'Retry'}
              </button>
            </section>
          ) : firstRun || showFirstTask ? null : !searchActive && !tasks.length ? (
            <section className="tm-panel p-4">
              <TaskEmptyState title={copy.activeEmptyTitle} text={copy.activeEmptyText} />
            </section>
          ) : searchActive ? (
            <section className="space-y-4" aria-label={copy.searchResultsTitle}>
              <div className="tm-search-results-heading">
                <h2 className="text-lg font-semibold tm-title">{copy.searchResultsTitle}</h2>
                <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">
                  {globalSearchResultCount}
                </span>
              </div>

              {globalSearchResultCount === 0 ? (
                <TaskEmptyState
                  title={copy.noResultsTitle}
                  text={copy.noAppResultsText}
                />
              ) : (
                <>
                  {searchTaskGroups.length > 0 ? (
                    <section className="space-y-4">
                      <div className="tm-search-results-heading">
                        <h3 className="text-base font-semibold tm-title">{copy.tasksResultsTitle}</h3>
                        <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">
                          {searchTaskResultCount}
                        </span>
                      </div>
                      {searchTaskGroups.map((group, groupIndex) => (
                        <QueueSection
                          key={group.key}
                          title={group.title}
                          count={group.count}
                          toneClassName={group.toneClassName}
                        >
                          <div className="tm-task-list-grid">
                            <TaskListBatch key={normalizedSearchQuery} items={positionedSearchTaskGroups[groupIndex]}>
                              {({ item: task, position }) => renderExecutionCard(task, group.queue, position, group.overdue)}
                            </TaskListBatch>
                          </div>
                        </QueueSection>
                      ))}
                    </section>
                  ) : null}

                  {noteSearchResults.length > 0 ? (
                    <QueueSection title={copy.notesResultsTitle} count={noteSearchResults.length}>
                      <div className="tm-search-results-grid">
                        {noteSearchResults.map((note) => {
                          const preview = searchPreview(searchQuery, note.summary, note.body);
                          return (
                            <button key={note.id} type="button" className="tm-card tm-search-result-card text-left"
                              ref={returnResult?.kind === 'note' && returnResult.id === note.id ? focusSearchResult : undefined}
                              onClick={() => openResult({ kind: 'note', id: note.id })}>
                              <span className="tm-search-result-meta">
                                <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">
                                  {copy.notesResultsTitle}
                                </span>
                                <span className="tm-badge tm-badge-note tm-chip tm-chip-rarity">
                                  {copy.rarityLabels[note.rarity]}
                                </span>
                              </span>
                              <span className="tm-search-result-title block">
                                {highlightMatch(note.title || copy.notesResultsTitle, normalizedSearchQuery)}
                              </span>
                              {preview ? (
                                <span className="tm-search-result-body">{highlightMatch(preview, normalizedSearchQuery)}</span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </QueueSection>
                  ) : null}

                  {skillSearchResults.length > 0 ? (
                    <QueueSection title={copy.skillsResultsTitle} count={skillSearchResults.length}>
                      <div className="tm-search-results-grid">
                        {skillSearchResults.map((item) => (
                          <button key={`${item.kind}-${item.id}`} type="button" className="tm-card tm-search-result-card text-left"
                            ref={returnResult?.kind === item.kind && returnResult.id === item.id ? focusSearchResult : undefined}
                            onClick={() => openResult({ kind: item.kind, id: item.id })}>
                            <span className="tm-search-result-meta">
                              <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">
                                {copy.searchResultKinds[item.kind]}
                              </span>
                              {typeof item.value === 'number' ? (
                                <span className="tm-badge tm-badge-note tm-chip tm-chip-xp">
                                  {item.value}
                                </span>
                              ) : null}
                            </span>
                            <span className="tm-search-result-title block">{highlightMatch(item.title, normalizedSearchQuery)}</span>
                            {item.note ? (
                              <span className="tm-search-result-body">{highlightMatch(searchPreview(searchQuery, item.note), normalizedSearchQuery)}</span>
                            ) : null}
                          </button>
                        ))}
                      </div>
                    </QueueSection>
                  ) : null}

                  {completedSearchResultCount > 0 ? (
                    <CompletedTodaySection
                      query={normalizedSearchQuery}
                      entries={visibleCompletedTodayEntries}
                      historyEntries={visibleCompletedHistoryEntries}
                      historyTotalCount={filteredCompletedHistoryEntries.length}
                      totalCount={completedTodayCount}
                      expanded={showCompletedToday}
                      historyExpanded={showCompletedHistory}
                      onToggle={() => setShowCompletedToday((prev) => !prev)}
                      onToggleHistory={() => setShowCompletedHistory((prev) => !prev)}
                      onUndo={(entry) => {
                        void undoTask(entry);
                      }}
                      onUndoHistory={(entry) => {
                        void undoHistoryEntry(entry);
                      }}
                      busyTaskId={loggingTaskId}
                      busyHistoryEventId={removingHistoryEventId}
                      taskStreakById={dailyTaskStreakById}
                      emptyStateText={copy.noCompletedByFilter}
                    />
                  ) : null}
                </>
              )}
            </section>
          ) : activeQueue === 'today' ? (
            <>
              <section className="tm-today-main-flow space-y-4">
                {hasSearchOrFilters &&
                visibleOverdueTasks.length === 0 &&
                visibleDueSoonTasks.length === 0 &&
                visibleTodayTasks.length === 0 &&
                nextPreviewTasks.length === 0 &&
                visibleCompletedTodayEntries.length === 0 ? (
                  <TaskEmptyState
                    title={copy.noResultsTitle}
                    text={copy.noResultsText}
                  />
                ) : (
                  <>
                    {visibleOverdueTasks.length > 0 ? (
                      <QueueSection
                        title={copy.overdue}
                        count={visibleOverdueTasks.length}
                        toneClassName="tm-today-overdue-section-title text-rose-200"
                      >
                        <div className="tm-task-list-grid">
                          <TaskListBatch key={filter} items={positionedOverdueTasks}>
                            {({ item: task, position }) => renderExecutionCard(task, 'today', position, true)}
                          </TaskListBatch>
                        </div>
                      </QueueSection>
                    ) : null}

                    {visibleDueSoonTasks.length > 0 ? (
                      <QueueSection title={copy.dueSoonTitle} count={visibleDueSoonTasks.length}>
                        <div className="tm-task-list-grid">
                          <TaskListBatch key={filter} items={positionedDueSoonTasks}>
                            {({ item: task, position }) => renderExecutionCard(task, 'today', position)}
                          </TaskListBatch>
                        </div>
                      </QueueSection>
                    ) : null}

                    {visibleTodayTasks.length > 0 ? todayList : isTodayDoneForNow ? (
                      <TaskEmptyState
                        title={copy.todayDoneTitle}
                        text={copy.todayDoneText}
                      />
                    ) : !hasSearchOrFilters ? (
                      <TaskEmptyState
                        title={copy.activeEmptyTitle}
                        text={copy.activeEmptyText}
                      />
                    ) : null}

                    <section className="tm-panel tm-today-next-panel p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="text-lg font-semibold tm-title">{copy.nextPreviewTitle}</h3>
                          <p className="text-sm text-amber-200/70">{copy.nextPreviewSubtitle}</p>
                        </div>
                        <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{nextTasks.length}</span>
                      </div>
                      {nextPreviewTasks.length > 0 ? (
                        <div className="space-y-2">
                          {nextPreviewTasks.map((task) => {
                            const nextRarityStyle = RARITY_STYLES[task.rarity] ?? RARITY_STYLES.common;
                            const nextDeadlineLabel = formatDeadline(getNextDeadlineDate(task), locale);
                            const nextMetadata = `${copy.periodicityLabels[task.periodicity]} · ${copy.valueLabel} ${getTaskValue(task)}`;
                            return (
                              <div
                                key={`next-preview-${task.id}`}
                                className={`tm-card ${nextRarityStyle.accent} border-l-4 ${nextRarityStyle.border} px-4 py-3 space-y-1`}
                              >
                                <p
                                  className={`tm-task-title tm-task-title-rarity ${getTaskValueToneClass(
                                    getTaskValue(task)
                                  )} text-base`}
                                >
                                  {task.title}
                                </p>
                                <p className="text-xs text-amber-200/70">
                                  {nextDeadlineLabel ? `${nextMetadata} · ${nextDeadlineLabel}` : nextMetadata}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <TaskEmptyState
                          title={copy.nextEmptyTitle}
                          text={copy.nextEmptyText}
                        />
                      )}
                      <button type="button" onClick={() => openQueueTab('next')} className="tm-button tm-button-ghost tm-button-sm w-full">
                        {copy.openNext}
                      </button>
                    </section>

                    {completedTodaySection}
                  </>
                )}
              </section>
            </>
          ) : (
            <section className="tm-panel tm-today-queue-panel p-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold tm-title">{copy.queueLabels[activeQueue]}</h2>
                  <p className="text-sm text-amber-200/70">
                    {copy.queueDescriptions[activeQueue]}
                  </p>
                </div>
                <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{queueCounts[activeQueue]}</span>
              </div>

              {currentQueueTasks.length > 0 ? (
                <div className="tm-task-list-grid">
                  <TaskListBatch key={activeQueue + filter} items={positionedCurrentQueueTasks}>
                    {({ item: task, position }) => renderExecutionCard(task, activeQueue, position)}
                  </TaskListBatch>
                </div>
              ) : hasSearchOrFilters ? (
                <TaskEmptyState
                  title={copy.noResultsTitle}
                  text={copy.noResultsText}
                />
              ) : activeQueue === 'inbox' ? (
                <TaskEmptyState
                  title={copy.inboxEmptyTitle}
                  text={copy.inboxEmptyText}
                />
              ) : activeQueue === 'backlog' ? (
                <TaskEmptyState
                  title={copy.backlogEmptyTitle}
                  text={copy.backlogEmptyText}
                />
              ) : (
                <TaskEmptyState
                  title={copy.nextEmptyTitle}
                  text={copy.nextQueueEmptyText}
                />
              )}
            </section>
          )}
          </TodayTaskWorkspace>
          {firstRun && topSummarySection}
        </div>
      </div>
      {completionFloatFx && !studioVisible ? <TaskCompletionFloatFx key={completionFloatFx.id} fx={completionFloatFx} /> : null}
      {completionFeedback && !studioVisible ? <CompletionFeedbackToast
        key={completionFeedback.id} feedback={completionFeedback} disabled={studioUndoDisabled}
        onUndo={() => void undoCompletion(completionFeedback.taskId, completionFeedback.completionEventId)}
      /> : null}
      {noticeProps && <TaskActionNotice {...noticeProps} destination={(task) => {
        const queue = surfacedTodayTaskIds.has(task.id) || surfacedDueSoonTaskIds.has(task.id) ||
          overdueTasks.some(item => item.id === task.id) ? 'today' : task.bucket;
        const hidden = queue !== activeQueue || filter !== 'all' || Boolean(normalizedSearchQuery);
        return {
          label: copy.queueLabels[queue],
          open: hidden ? () => {
            setSearchQuery('');
            setFilter('all');
            openQueueTab(queue);
          } : undefined
        };
      }} />}

      {studioVisible && studioTaskMenu && studioMenuTask ? <TaskActionMenu
        anchor={studioTaskMenu.pointer} label={copy.actionsFor(studioMenuTask.title)}
        copy={{ ...copy, details: copy.showDetails, plan: copy.move, focus: studioTaskMenu.completed ? undefined : copy.focus }}
        busy={studioUndoDisabled || studioTaskOperation} deleting={deletingTaskId === studioMenuTask.id}
        moveTargets={studioTaskMenu.completed ? undefined : moveTargets.get(studioMenuTask.id)}
        showPenaltyAction={studioMenuCanSkip} themeClassName={getPortalThemeClassName()}
        onClose={() => setStudioTaskMenu(null)}
        onAction={(action) => {
          if (studioUndoDisabled || studioTaskOperationRef.current) return;
          const current = tasks.find((task) => task.id === studioMenuTask.id && !task.archived);
          if (current) runTaskMenuAction(action, current, studioMenuHandlers);
        }}
      /> : null}
      {studioVisible && studioTaskDetails && studioDetailsTask ? <TaskDetailsDialog
        key={studioDetailsTask.id} title={studioDetailsTask.title}
        closeLabel={locale === 'ru' ? 'Закрыть' : 'Close'} themeClassName={getPortalThemeClassName()}
        onClose={() => setStudioTaskDetails(null)}>
        <p className="tm-task-details-dialog-context">
          {copy.periodicityLabels[studioDetailsTask.periodicity]} · {copy.valueLabel} {getTaskValue(studioDetailsTask)}
          {studioDetailsTask.projectId && projectsById.get(studioDetailsTask.projectId)
            ? ` · ${projectsById.get(studioDetailsTask.projectId)?.title}` : ''}
        </p>
        <ExecutionTaskDetails task={studioDetailsTask} planning={studioTaskDetails.planning}
          busy={studioUndoDisabled || studioTaskOperation}
          onMoveToBucket={(task, bucket) => {
            if (studioUndoDisabled || studioTaskOperationRef.current) return;
            setStudioTaskDetails(null);
            runStudioTaskOperation(() => moveTaskToBucket(task, bucket));
          }}
          onProgressChange={(task, value) => {
            // Keep the native continuous range/number input behavior: disabling
            // the focused field after each character would interrupt editing.
            void updateTaskProgress(task, value);
          }}
          onChecklistItemToggle={(task, itemId) => runStudioTaskOperation(() => toggleChecklistItem(task, itemId))}
        />
      </TaskDetailsDialog> : null}

      <AddTaskModal
        open={adding}
        defaultBucket={activeQueue}
        onClose={() => setAdding(false)}
        onCreated={onTaskSaved}
        skillOptions={skillOptions}
        projects={projects}
      />
      <CalendarModal
        open={calendarTask !== null}
        task={calendarTask}
        value={calendarValue}
        onChange={setCalendarValue}
        onCancel={() => setCalendarTask(null)}
        onConfirm={confirmCalendar}
      />
      <LogDateModal
        open={logDateTask !== null}
        task={logDateTask}
        value={logDateValue}
        busy={logDateTask ? loggingTaskId === logDateTask.id : false}
        onChange={setLogDateValue}
        onCancel={() => setLogDateTask(null)}
        onConfirm={() => {
          void confirmLogDate();
        }}
      />
      <EditTaskModal
        open={editingTask !== null}
        task={editingTask}
        onClose={() => setEditingTask(null)}
        onSaved={onTaskSaved}
        skillOptions={skillOptions}
        projects={projects}
      />
    </div>
  );
}
