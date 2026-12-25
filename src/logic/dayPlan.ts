import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import type { AppLocale } from '../i18n/appLocale';
import { getTaskQuotaProgress } from './taskQuota';
import {
  buildTaskStatusById, getCurrentPeriodDeadline, isSameLocalDate, isTaskAllowedInTodayFlow,
  shouldSurfaceTaskInToday
} from './taskStatus';

export type PlanScope = 'today' | 'tomorrow' | 'undated';

function isScheduledForTomorrow(task: Task, date: Date, deadline: Date | null) {
  if (deadline) return isSameLocalDate(deadline, date);
  if (task.periodicity === 'daily') return true;
  if (task.periodicity === 'one-time' || task.quota) return false;
  // Like the calendar, undated weekly, monthly and yearly tasks recur from their creation date.
  const occurrence = getCurrentPeriodDeadline({ ...task, deadline: task.createdAt }, date);
  return Boolean(occurrence && isSameLocalDate(occurrence, date));
}

export function buildDayPlan(tasks: Task[], events: LedgerEvent[], scope: PlanScope, locale: AppLocale, now = new Date()) {
  const date = scope === 'tomorrow' ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) : now;
  const statuses = buildTaskStatusById(tasks, events, date);
  const quotas = scope === 'tomorrow' ? getTaskQuotaProgress(tasks, events, date) : undefined;
  const language = locale === 'ru' ? 'ru-RU' : 'en-US';
  const dateFormat = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' });
  const timeFormat = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
  const lines: string[] = [];

  for (const task of tasks) {
    const status = statuses[task.id];
    if (status === 'completed' || status === 'missed' || quotas?.get(task.id)?.reached) continue;
    const deadline = getCurrentPeriodDeadline(task, date);
    if (scope === 'undated') {
      // The undated list spans all queues, including repeats on other weekdays.
      if (deadline) continue;
    } else if (!isTaskAllowedInTodayFlow(task, date)) {
      continue;
    } else if (scope === 'tomorrow') {
      if (!isScheduledForTomorrow(task, date, deadline)) continue;
    } else if (status !== 'overdue' && task.bucket !== 'today' && !shouldSurfaceTaskInToday(task, date)) {
      continue;
    }

    let line = task.title.trim().replace(/\s+/g, ' ');
    if (deadline) {
      const time = timeFormat.format(deadline);
      const when = isSameLocalDate(date, deadline) ? time : `${dateFormat.format(deadline)}, ${time}`;
      const due = locale === 'ru' ? 'срок' : 'due';
      line += ` — ${due} ${when}`;
      if (status === 'overdue') line += locale === 'ru' ? ' (просрочено)' : ' (overdue)';
    }
    lines.push(`${lines.length + 1}. ${line}`);
  }

  const heading = scope === 'undated'
    ? (locale === 'ru' ? 'Задачи без даты для мотивационного видео' : 'Undated tasks for a motivational video')
    : `${locale === 'ru' ? 'План на' : 'Plan for'} ${dateFormat.format(date)}`;
  const count = lines.length;
  if (!lines.length) lines.push(locale === 'ru' ? 'Задач нет.' : 'No tasks.');
  return { text: [heading, ...lines].join('\n'), count };
}

export function buildDayPlanText(tasks: Task[], events: LedgerEvent[], scope: PlanScope, locale: AppLocale, now = new Date()) {
  return buildDayPlan(tasks, events, scope, locale, now).text;
}
