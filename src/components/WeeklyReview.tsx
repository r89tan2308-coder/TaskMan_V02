import { memo, useId, useMemo, useState } from 'react';
import type { Task } from '../entities/task/types';
import { useCurrentTime } from '../hooks/useCurrentTime';
import { useLocale } from '../i18n/appLocale';
import { startOfLocalDay } from '../logic/taskStatus';
import { buildNextWeekPlan, buildWeeklyReview, type buildAnalyticsHistory } from '../logic/weeklyReview';
import { listProjects } from '../services/projectsService';
import { listTasks } from '../services/tasksService';
import { showAppAlert } from './AppDialog';
import { TaskActionNotice, useTaskNotice } from './TaskActionNotice';
import { TaskEditorModal } from './TaskEditorModal';
import './WeeklyReview.css';

const copyByLocale = {
  ru: {
    title: 'Еженедельный обзор',
    previous: 'Предыдущая неделя', next: 'Следующая неделя',
    current: 'Текущая неделя', reset: 'К текущей неделе',
    tasks: 'Выполнено', missed: 'Пропущено', activeDays: 'Активные дни', xp: 'Получено XP',
    comparison: 'Изменения по сравнению с периодом', unchanged: 'Без изменений',
    empty: 'За эти дни пока нет выполнений, пропусков или начислений XP.',
    breakdown: 'Итоги по дням', day: 'День',
    plan: 'Сроки следующей недели', create: 'Запланировать задачу на следующую неделю', more: 'Показать ещё',
    failed: 'Не удалось загрузить проекты. Попробуйте ещё раз.',
    help: 'Активным считается день с выполненной задачей. XP учитывает выполнения и корректировки. Покупки и штрафы за пропуски в сумму не входят.'
  },
  en: {
    title: 'Weekly review',
    previous: 'Previous week', next: 'Next week',
    current: 'Current week', reset: 'Back to this week',
    tasks: 'Completed', missed: 'Skipped', activeDays: 'Active days', xp: 'XP earned',
    comparison: 'Changes compared with', unchanged: 'No change',
    empty: 'No completions, skips or XP earned during this period.',
    breakdown: 'Daily breakdown', day: 'Day',
    plan: 'Due next week', create: 'Plan a task for next week', more: 'Show more',
    failed: 'Could not load projects. Please try again.',
    help: 'An active day includes at least one completed task. XP includes completions and adjustments. Purchases and skip penalties are excluded.'
  }
};

const metrics = ['tasks', 'activeDays', 'missed', 'xp'] as const;
const PLAN_PAGE_SIZE = 7;

export const WeeklyReview = memo(function WeeklyReview({ history, tasks, onTasksChange }: {
  history: ReturnType<typeof buildAnalyticsHistory>;
  tasks: Task[];
  onTasksChange: (tasks: Task[]) => void;
}) {
  const { totals, latest } = history;
  const { locale } = useLocale();
  const copy = copyByLocale[locale];
  const titleId = useId();
  const [selection, setSelection] = useState<Date | null>(null);
  const now = useCurrentTime();
  const midnight = startOfLocalDay(new Date(now)).getTime();
  const { isCurrent, week, previous, next } = useMemo(
    () => buildWeeklyReview(totals, new Date(midnight), selection),
    [totals, midnight, selection]
  );
  const plan = useMemo(() => buildNextWeekPlan(tasks, latest, new Date(midnight)), [tasks, latest, midnight]);
  const [visibleCount, setVisibleCount] = useState(PLAN_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [editor, setEditor] = useState<{
    projects: Awaited<ReturnType<typeof listProjects>>;
    defaultDeadline: string;
  } | null>(null);
  const { onTaskSaved, noticeProps } = useTaskNotice(async () => onTasksChange(await listTasks()));
  const openPlanner = async () => {
    setLoading(true);
    try {
      setEditor({ projects: await listProjects(), defaultDeadline: plan.defaultDeadline });
    } catch {
      await showAppAlert(copy.failed);
    } finally {
      setLoading(false);
    }
  };
  const { period, weekday, time, number } = useMemo(() => ({
    period: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
    time: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    number: new Intl.NumberFormat(locale)
  }), [locale]);
  const range = ({ start, end }: { start: Date; end: Date }) => {
    if (start.getTime() === end.getTime()) return period.format(start);
    return period.formatRange?.(start, end) ?? `${period.format(start)} – ${period.format(end)}`;
  };

  return (
    <section className="tm-panel-soft tm-weekly-review" aria-labelledby={titleId}>
      <div className="tm-weekly-heading">
        <div>
          <h2 id={titleId} className="tm-title text-lg font-semibold">{copy.title}</h2>
          <p className="text-sm" aria-live="polite" aria-atomic="true">{range(week)}</p>
        </div>
        <div className="tm-weekly-navigation">
          <button type="button" className="tm-button tm-button-ghost" aria-label={copy.previous}
            onClick={() => setSelection(previous.start)}>‹</button>
          <button type="button" className="tm-button tm-button-ghost tm-button-sm"
            disabled={isCurrent} onClick={() => setSelection(null)}>
            {isCurrent ? copy.current : copy.reset}
          </button>
          <button type="button" className="tm-button tm-button-ghost" aria-label={copy.next}
            disabled={isCurrent} onClick={() => setSelection(next)}>›</button>
        </div>
      </div>
      <dl className="tm-weekly-metrics">
        {metrics.map(key => {
          const delta = week.summary[key] - previous.summary[key];
          return (
            <div key={key}>
              <dt>{copy[key]}</dt>
              <dd>
                <strong>{number.format(week.summary[key])}</strong>
                <span className="tm-weekly-difference">
                  {delta === 0 ? (
                    <><span aria-hidden="true">±0</span><span className="sr-only">{copy.unchanged}</span></>
                  ) : (delta > 0 ? '+' : '') + number.format(delta)}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="text-xs opacity-80">{copy.comparison} {range(previous)}</p>
      {!week.summary.tasks && !week.summary.missed && !week.summary.xp && (
        <p className="text-sm">{copy.empty}</p>
      )}
      <details>
        <summary>{copy.breakdown}</summary>
        <table aria-label={copy.breakdown}>
          <thead>
            <tr>
              <th scope="col">{copy.day}</th>
              <th scope="col">{copy.tasks}</th>
              <th scope="col">{copy.missed}</th>
              <th scope="col">XP</th>
            </tr>
          </thead>
          <tbody>
            {week.days.map(day => (
              <tr key={day.key}>
                <th scope="row"><time dateTime={day.key}>{weekday.format(day.date)}</time></th>
                <td>{number.format(day.tasks)}</td>
                <td>{number.format(day.missed)}</td>
                <td>{number.format(day.xp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs opacity-80">{copy.help}</p>
      </details>
      {isCurrent && (
        <div className="tm-weekly-plan">
          <h3 className="text-sm font-semibold">{copy.plan} · {range(plan)}</h3>
          {plan.deadlines.length > 0 && (
            <ul aria-label={copy.plan}>
              {plan.deadlines.slice(0, visibleCount).map(({ task, date }) => (
                <li key={task.id + date.getTime()}>
                  <time dateTime={date.toISOString()}>{time.format(date)}</time>
                  <span>{task.title}</span>
                </li>
              ))}
            </ul>
          )}
          {visibleCount < plan.deadlines.length && (
            <button type="button" className="tm-button tm-button-ghost tm-button-sm"
              onClick={() => setVisibleCount(count => count + PLAN_PAGE_SIZE)}>
              {copy.more} · {number.format(visibleCount)} / {number.format(plan.deadlines.length)}
            </button>
          )}
          <button type="button" className="tm-button tm-button-ghost" disabled={loading}
            onClick={openPlanner}>{copy.create}</button>
        </div>
      )}
      {editor && <TaskEditorModal open mode="create" defaultBucket="next"
        {...editor} onClose={() => setEditor(null)} onSaved={onTaskSaved} />}
      {noticeProps && <TaskActionNotice {...noticeProps} />}
    </section>
  );
});
