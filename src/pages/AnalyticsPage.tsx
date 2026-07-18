import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { listEvents } from '../db/repositories/ledgerRepo';
import { LedgerEvent } from '../entities/ledger/types';
import { Task } from '../entities/task/types';
import { useLocale, type AppLocale } from '../i18n/appLocale';
import { xpForTask } from '../logic/xp';
import { listTasks } from '../services/tasksService';

type AnalyticsMetric = 'xp' | 'tasks';
type SeriesPoint = { date: Date; value: number };
type PlotPoint = SeriesPoint & { safeValue: number; x: number; y: number };
type ChartGranularity = 'day' | 'month';
type LineChartPeriod = 'month' | 'quarter' | 'year';

const PLOT_X_INSET = 3;
const PLOT_Y_INSET = 6;

const pluralizeRu = (count: number, one: string, few: string, many: string) => {
  const abs = Math.abs(count);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};

const ANALYTICS_COPY = {
  ru: {
    title: 'Аналитика',
    ledgerTitle: 'Журнал активности',
    ledgerSubtitle: 'Динамика результатов по периодам',
    dateLocale: 'ru-RU',
    metricLabels: {
      xp: 'XP за день',
      tasks: 'Задач за день'
    } satisfies Record<AnalyticsMetric, string>,
    metricTitles: {
      xp: 'XP',
      tasks: 'Задачи'
    } satisfies Record<AnalyticsMetric, string>,
    metricAria: 'Метрика аналитики',
    periods: {
      week: 'Неделя',
      month: 'Месяц',
      quarter: 'Квартал',
      year: 'Год'
    },
    chartAria: {
      month: (metric: string) => `${metric} · месяц`,
      quarter: (metric: string) => `${metric} · квартал`,
      year: (metric: string) => `${metric} · год`
    },
    loading: 'Загружаем аналитику...',
    peak: 'Пик',
    noData: 'Нет данных',
    topByValue: 'Топ по ценности',
    rankingSubtitle: 'Самые ценные задачи',
    rankingAria: 'Задачи с наибольшей ценностью',
    rankingColumns: {
      index: '№',
      task: 'Задача',
      value: 'Ценность'
    },
    topCount: (count: number) => `Топ ${count}`,
    noTasks: 'Задач пока нет.',
    taskCount: (count: number) =>
      `${count} ${pluralizeRu(count, 'задача', 'задачи', 'задач')}`
  },
  en: {
    title: 'Analytics',
    ledgerTitle: 'Activity ledger',
    ledgerSubtitle: 'Performance trends across time periods',
    dateLocale: 'en-US',
    metricLabels: {
      xp: 'XP per day',
      tasks: 'Tasks per day'
    } satisfies Record<AnalyticsMetric, string>,
    metricTitles: {
      xp: 'XP',
      tasks: 'Tasks'
    } satisfies Record<AnalyticsMetric, string>,
    metricAria: 'Analytics metric',
    periods: {
      week: 'Week',
      month: 'Month',
      quarter: 'Quarter',
      year: 'Year'
    },
    chartAria: {
      month: (metric: string) => `${metric} · month`,
      quarter: (metric: string) => `${metric} · quarter`,
      year: (metric: string) => `${metric} · year`
    },
    loading: 'Loading analytics...',
    peak: 'Peak',
    noData: 'No data',
    topByValue: 'Top by value',
    rankingSubtitle: 'Highest-value tasks',
    rankingAria: 'Tasks with the highest value',
    rankingColumns: {
      index: 'No.',
      task: 'Task',
      value: 'Value'
    },
    topCount: (count: number) => `Top ${count}`,
    noTasks: 'No tasks yet.',
    taskCount: (count: number) => `${count} task${count === 1 ? '' : 's'}`
  }
} satisfies Record<AppLocale, unknown>;

type AnalyticsCopy = (typeof ANALYTICS_COPY)[AppLocale];

const pad2 = (value: number) => value.toString().padStart(2, '0');
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const addDays = (date: Date, amount: number) => {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
};
const addMonths = (date: Date, amount: number) =>
  new Date(date.getFullYear(), date.getMonth() + amount, 1);

const buildAxis = (maxValue: number, desiredTicks: number) => {
  const safeMax = Math.max(1, Math.ceil(maxValue));
  const steps = Math.max(2, desiredTicks);
  const roughStep = Math.max(1, safeMax / (steps - 1));
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const residual = roughStep / magnitude;
  const niceResidual = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10;
  const step = niceResidual * magnitude;
  const axisMax = Math.ceil(safeMax / step) * step;
  const ticks: number[] = [];
  for (let value = axisMax; value >= 0; value -= step) {
    ticks.push(value);
  }
  if (ticks[ticks.length - 1] !== 0) ticks.push(0);
  return { max: axisMax, ticks };
};

const getLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
const getMonthKey = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
const getTaskValue = (task: Task) =>
  typeof task.xpOverride === 'number' ? task.xpOverride : xpForTask(task);

const buildDailySeriesRange = (
  startDate: Date,
  endDate: Date,
  events: LedgerEvent[],
  tasksById: Map<string, Task>,
  metric: AnalyticsMetric
): SeriesPoint[] => {
  const start = startOfDay(startDate);
  const end = startOfDay(endDate);
  const points: SeriesPoint[] = [];
  const index = new Map<string, SeriesPoint>();
  const latestTaskEventByDay = new Map<string, Map<string, LedgerEvent>>();
  const adjustmentByDay = new Map<string, number>();

  let current = new Date(start);
  while (current <= end) {
    const point = { date: new Date(current), value: 0 };
    points.push(point);
    index.set(getLocalDateKey(current), point);
    current = addDays(current, 1);
  }

  for (const event of events) {
    const eventDate = new Date(event.createdAt);
    if (Number.isNaN(eventDate.getTime())) continue;
    const key = getLocalDateKey(eventDate);
    if (!index.has(key)) continue;
    if (event.kind === 'task' && event.taskId) {
      const taskMap = latestTaskEventByDay.get(key) ?? new Map<string, LedgerEvent>();
      const existing = taskMap.get(event.taskId);
      if (!existing || Date.parse(existing.createdAt) < Date.parse(event.createdAt)) {
        taskMap.set(event.taskId, event);
      }
      latestTaskEventByDay.set(key, taskMap);
    } else if (event.kind === 'adjustment') {
      adjustmentByDay.set(key, (adjustmentByDay.get(key) ?? 0) + event.deltaXp);
    }
  }

  for (const point of points) {
    const key = getLocalDateKey(point.date);
    const taskMap = latestTaskEventByDay.get(key);
    if (metric === 'tasks') {
      let count = 0;
      if (taskMap) {
        for (const event of taskMap.values()) {
          if (event.deltaXp <= 0) continue;
          count += 1;
        }
      }
      point.value = count;
      continue;
    }

    let total = adjustmentByDay.get(key) ?? 0;
    if (taskMap) {
      for (const event of taskMap.values()) {
        if (event.deltaXp <= 0) continue;
        const task = event.taskId ? tasksById.get(event.taskId) : undefined;
        if (!task) continue;
        total += getTaskValue(task);
      }
    }
    point.value = total;
  }

  return points;
};

const buildDailySeries = (
  days: number,
  events: LedgerEvent[],
  tasksById: Map<string, Task>,
  metric: AnalyticsMetric
) => {
  const end = startOfDay(new Date());
  const start = addDays(end, -(days - 1));
  return buildDailySeriesRange(start, end, events, tasksById, metric);
};

const buildMonthlySeries = (
  months: number,
  events: LedgerEvent[],
  tasksById: Map<string, Task>,
  metric: AnalyticsMetric
): SeriesPoint[] => {
  const currentMonth = startOfMonth(new Date());
  const startMonth = addMonths(currentMonth, -(months - 1));
  const endMonth = addDays(addMonths(currentMonth, 1), -1);
  const dailySeries = buildDailySeriesRange(startMonth, endMonth, events, tasksById, metric);
  const points: SeriesPoint[] = [];
  const index = new Map<string, SeriesPoint>();

  for (let offset = 0; offset < months; offset += 1) {
    const date = addMonths(startMonth, offset);
    const point = { date, value: 0 };
    points.push(point);
    index.set(getMonthKey(date), point);
  }

  for (const point of dailySeries) {
    const key = getMonthKey(point.date);
    const monthPoint = index.get(key);
    if (monthPoint) {
      monthPoint.value += point.value;
    }
  }

  return points;
};

const buildLinePoints = (series: SeriesPoint[], axisMax: number) => {
  if (series.length === 0) return '';
  const safeMax = Math.max(1, axisMax);
  return series
    .map((point, index) => {
      const ratio = Math.min(1, Math.max(0, toSafeValue(point.value) / safeMax));
      const x =
        series.length === 1
          ? 50
          : PLOT_X_INSET +
            (index / (series.length - 1)) * (100 - PLOT_X_INSET * 2);
      const y = PLOT_Y_INSET + (1 - ratio) * (100 - PLOT_Y_INSET * 2);
      return `${x},${y}`;
    })
    .join(' ');
};

const buildAreaPoints = (linePoints: string) =>
  linePoints ? `0,100 ${linePoints} 100,100` : '';

const buildPlotPoints = (series: SeriesPoint[], axisMax: number): PlotPoint[] => {
  const safeMax = Math.max(1, axisMax);
  return series.map((point, index) => {
    const safeValue = toSafeValue(point.value);
    const ratio = Math.min(1, Math.max(0, safeValue / safeMax));
    const x =
      series.length === 1
        ? 50
        : PLOT_X_INSET +
          (index / (series.length - 1)) * (100 - PLOT_X_INSET * 2);
    const y = PLOT_Y_INSET + (1 - ratio) * (100 - PLOT_Y_INSET * 2);
    return {
      ...point,
      safeValue,
      x,
      y
    };
  });
};

const formatWeekday = (date: Date, dateLocale: string) =>
  date.toLocaleDateString(dateLocale, { weekday: 'short' });

const formatMonthDay = (date: Date) => String(date.getDate());

const formatTooltipDate = (date: Date) =>
  `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}`;
const formatMonthLabel = (date: Date, dateLocale: string) =>
  date.toLocaleDateString(dateLocale, { month: 'short' });
const formatMonthNumber = (date: Date) => pad2(date.getMonth() + 1);
const formatMonthTooltip = (date: Date) =>
  `${pad2(date.getMonth() + 1)}.${date.getFullYear()}`;

const toSafeValue = (value: number) => (Number.isFinite(value) ? value : 0);

const formatAxisValue = (value: number) => String(Math.round(value));
const formatMetricValue = (value: number, metric: AnalyticsMetric, copy: AnalyticsCopy) =>
  metric === 'xp' ? `${formatAxisValue(value)} XP` : copy.taskCount(Math.round(value));
const formatMetricTotal = (value: number, metric: AnalyticsMetric, copy: AnalyticsCopy) =>
  metric === 'xp' ? `+${formatAxisValue(value)} XP` : copy.taskCount(Math.round(value));

const getPeakIndex = (series: SeriesPoint[]) => {
  if (series.length === 0) return -1;
  return series.reduce((bestIndex, point, index) => {
    const bestValue = toSafeValue(series[bestIndex]?.value ?? 0);
    return toSafeValue(point.value) > bestValue ? index : bestIndex;
  }, 0);
};

const formatPointDate = (date: Date, granularity: ChartGranularity) =>
  granularity === 'day' ? formatTooltipDate(date) : formatMonthTooltip(date);

const buildPeakSummary = (
  series: SeriesPoint[],
  total: number,
  granularity: ChartGranularity,
  metric: AnalyticsMetric,
  copy: AnalyticsCopy
) => {
  if (total <= 0) return copy.noData;
  const peak = series[getPeakIndex(series)];
  if (!peak) return copy.noData;
  return `${copy.peak}: ${formatPointDate(peak.date, granularity)} · ${formatMetricValue(
    toSafeValue(peak.value),
    metric,
    copy
  )}`;
};

function LineChartHotspots({
  points,
  activeIndex,
  onSelect,
  metric,
  copy,
  granularity
}: {
  points: PlotPoint[];
  activeIndex: number;
  onSelect: (index: number) => void;
  metric: AnalyticsMetric;
  copy: AnalyticsCopy;
  granularity: ChartGranularity;
}) {
  return (
    <>
      <div
        className="tm-line-chart-hotspots"
        style={{ '--tm-chart-point-count': Math.max(1, points.length) } as CSSProperties}
      >
        {points.map((point, index) => {
          const dateLabel = formatPointDate(point.date, granularity);
          const valueLabel = formatMetricValue(point.safeValue, metric, copy);
          return (
            <button
              key={`hotspot-${dateLabel}`}
              type="button"
              className={`tm-line-chart-hotspot${
                index === activeIndex ? ' tm-line-chart-hotspot-active' : ''
              }`}
              style={{ left: `${point.x}%` }}
              aria-label={`${dateLabel}: ${valueLabel}`}
              aria-pressed={index === activeIndex}
              onMouseEnter={() => onSelect(index)}
              onFocus={() => onSelect(index)}
              onClick={() => onSelect(index)}
            />
          );
        })}
      </div>
      <div className="tm-analytics-point-layer tm-elegant-analytics-only" aria-hidden="true">
        {points.map((point, index) => (
          <span
            key={`elegant-point-${formatPointDate(point.date, granularity)}`}
            className={`tm-analytics-point${
              index === activeIndex ? ' tm-analytics-point--active' : ''
            }`}
            style={{
              left: `${point.x}%`,
              top: `${point.y}%`,
              pointerEvents: 'none'
            }}
          />
        ))}
      </div>
    </>
  );
}

function LineChartGradientDefs({ period }: { period: LineChartPeriod }) {
  return (
    <defs>
      <linearGradient id={`tm-analytics-${period}-area`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#e2c18b" stopOpacity="0.32" />
        <stop offset="52%" stopColor="#c89c63" stopOpacity="0.12" />
        <stop offset="100%" stopColor="#6b5136" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={`tm-analytics-${period}-line`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#9b7448" />
        <stop offset="48%" stopColor="#f0d7a7" />
        <stop offset="100%" stopColor="#c89c63" />
      </linearGradient>
    </defs>
  );
}

export function AnalyticsPage() {
  const { locale } = useLocale();
  const copy = ANALYTICS_COPY[locale];
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<LedgerEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [metric, setMetric] = useState<AnalyticsMetric>('xp');
  const [selectedWeeklyIndex, setSelectedWeeklyIndex] = useState(-1);
  const [selectedMonthlyIndex, setSelectedMonthlyIndex] = useState(-1);
  const [selectedQuarterIndex, setSelectedQuarterIndex] = useState(-1);
  const [selectedYearIndex, setSelectedYearIndex] = useState(-1);

  const load = async () => {
    setLoading(true);
    const [tasksData, eventsData] = await Promise.all([listTasks(), listEvents()]);
    setTasks(tasksData);
    setEvents(eventsData);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const tasksById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks]
  );

  const weeklySeries = useMemo(
    () => buildDailySeries(7, events, tasksById, metric),
    [events, tasksById, metric]
  );
  const monthlySeries = useMemo(
    () => buildDailySeries(30, events, tasksById, metric),
    [events, tasksById, metric]
  );
  const quarterSeries = useMemo(
    () => buildMonthlySeries(4, events, tasksById, metric),
    [events, tasksById, metric]
  );
  const yearSeries = useMemo(
    () => buildMonthlySeries(12, events, tasksById, metric),
    [events, tasksById, metric]
  );

  const weeklyTotal = useMemo(
    () => weeklySeries.reduce((sum, point) => sum + toSafeValue(point.value), 0),
    [weeklySeries]
  );

  const monthlyTotal = useMemo(
    () => monthlySeries.reduce((sum, point) => sum + toSafeValue(point.value), 0),
    [monthlySeries]
  );
  const quarterTotal = useMemo(
    () => quarterSeries.reduce((sum, point) => sum + toSafeValue(point.value), 0),
    [quarterSeries]
  );
  const yearTotal = useMemo(
    () => yearSeries.reduce((sum, point) => sum + toSafeValue(point.value), 0),
    [yearSeries]
  );

  const weeklyMax = useMemo(
    () =>
      Math.max(
        1,
        ...weeklySeries.map((point) => Math.max(0, toSafeValue(point.value)))
      ),
    [weeklySeries]
  );

  const monthlyMax = useMemo(
    () =>
      Math.max(
        1,
        ...monthlySeries.map((point) => Math.max(0, toSafeValue(point.value)))
      ),
    [monthlySeries]
  );
  const quarterMax = useMemo(
    () =>
      Math.max(
        1,
        ...quarterSeries.map((point) => Math.max(0, toSafeValue(point.value)))
      ),
    [quarterSeries]
  );
  const yearMax = useMemo(
    () =>
      Math.max(
        1,
        ...yearSeries.map((point) => Math.max(0, toSafeValue(point.value)))
      ),
    [yearSeries]
  );

  const weeklyAxis = useMemo(() => buildAxis(weeklyMax, 5), [weeklyMax]);
  const monthlyAxis = useMemo(() => buildAxis(monthlyMax, 5), [monthlyMax]);
  const quarterAxis = useMemo(() => buildAxis(quarterMax, 5), [quarterMax]);
  const yearAxis = useMemo(() => buildAxis(yearMax, 5), [yearMax]);

  const monthlyLinePoints = useMemo(() => {
    return buildLinePoints(monthlySeries, monthlyAxis.max);
  }, [monthlySeries, monthlyAxis.max]);

  const monthlyAreaPoints = useMemo(() => {
    return buildAreaPoints(monthlyLinePoints);
  }, [monthlyLinePoints]);

  const quarterLinePoints = useMemo(
    () => buildLinePoints(quarterSeries, quarterAxis.max),
    [quarterSeries, quarterAxis.max]
  );
  const quarterAreaPoints = useMemo(
    () => buildAreaPoints(quarterLinePoints),
    [quarterLinePoints]
  );

  const yearLinePoints = useMemo(
    () => buildLinePoints(yearSeries, yearAxis.max),
    [yearSeries, yearAxis.max]
  );
  const yearAreaPoints = useMemo(() => buildAreaPoints(yearLinePoints), [yearLinePoints]);

  const monthlyPlotPoints = useMemo(
    () => buildPlotPoints(monthlySeries, monthlyAxis.max),
    [monthlySeries, monthlyAxis.max]
  );
  const quarterPlotPoints = useMemo(
    () => buildPlotPoints(quarterSeries, quarterAxis.max),
    [quarterSeries, quarterAxis.max]
  );
  const yearPlotPoints = useMemo(
    () => buildPlotPoints(yearSeries, yearAxis.max),
    [yearSeries, yearAxis.max]
  );

  useEffect(() => {
    if (!weeklySeries.length) {
      setSelectedWeeklyIndex(-1);
      return;
    }
    setSelectedWeeklyIndex((prev) =>
      prev >= 0 && prev < weeklySeries.length ? prev : weeklySeries.length - 1
    );
  }, [weeklySeries.length]);

  useEffect(() => {
    if (!monthlyPlotPoints.length) {
      setSelectedMonthlyIndex(-1);
      return;
    }
    setSelectedMonthlyIndex((prev) =>
      prev >= 0 && prev < monthlyPlotPoints.length ? prev : monthlyPlotPoints.length - 1
    );
  }, [monthlyPlotPoints.length]);

  useEffect(() => {
    if (!quarterPlotPoints.length) {
      setSelectedQuarterIndex(-1);
      return;
    }
    setSelectedQuarterIndex((prev) =>
      prev >= 0 && prev < quarterPlotPoints.length ? prev : quarterPlotPoints.length - 1
    );
  }, [quarterPlotPoints.length]);

  useEffect(() => {
    if (!yearPlotPoints.length) {
      setSelectedYearIndex(-1);
      return;
    }
    setSelectedYearIndex((prev) =>
      prev >= 0 && prev < yearPlotPoints.length ? prev : yearPlotPoints.length - 1
    );
  }, [yearPlotPoints.length]);

  const weeklyActiveIndex = weeklySeries.length
    ? Math.min(Math.max(selectedWeeklyIndex, 0), weeklySeries.length - 1)
    : -1;
  const monthlyActiveIndex = monthlyPlotPoints.length
    ? Math.min(Math.max(selectedMonthlyIndex, 0), monthlyPlotPoints.length - 1)
    : -1;
  const quarterActiveIndex = quarterPlotPoints.length
    ? Math.min(Math.max(selectedQuarterIndex, 0), quarterPlotPoints.length - 1)
    : -1;
  const yearActiveIndex = yearPlotPoints.length
    ? Math.min(Math.max(selectedYearIndex, 0), yearPlotPoints.length - 1)
    : -1;

  const weeklyActivePoint = weeklyActiveIndex >= 0 ? weeklySeries[weeklyActiveIndex] : null;
  const monthlyActivePoint = monthlyActiveIndex >= 0 ? monthlyPlotPoints[monthlyActiveIndex] : null;
  const quarterActivePoint = quarterActiveIndex >= 0 ? quarterPlotPoints[quarterActiveIndex] : null;
  const yearActivePoint = yearActiveIndex >= 0 ? yearPlotPoints[yearActiveIndex] : null;

  const weeklyPeakIndex = weeklyTotal > 0 ? getPeakIndex(weeklySeries) : -1;
  const monthlyPeakIndex = monthlyTotal > 0 ? getPeakIndex(monthlySeries) : -1;
  const quarterPeakIndex = quarterTotal > 0 ? getPeakIndex(quarterSeries) : -1;
  const yearPeakIndex = yearTotal > 0 ? getPeakIndex(yearSeries) : -1;

  const weeklyPeakSummary = buildPeakSummary(weeklySeries, weeklyTotal, 'day', metric, copy);
  const monthlyPeakSummary = buildPeakSummary(monthlySeries, monthlyTotal, 'day', metric, copy);
  const quarterPeakSummary = buildPeakSummary(quarterSeries, quarterTotal, 'month', metric, copy);
  const yearPeakSummary = buildPeakSummary(yearSeries, yearTotal, 'month', metric, copy);

  const topTasks = useMemo(
    () =>
      [...tasks]
        .map((task) => ({ task, value: getTaskValue(task) }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5),
    [tasks]
  );
  const topTaskMax = useMemo(
    () => Math.max(1, ...topTasks.map(({ value }) => Math.max(0, value))),
    [topTasks]
  );
  const metricLabel = copy.metricLabels[metric];
  const metricTitle = copy.metricTitles[metric];

  return (
    <div className="min-h-screen tm-analytics-page" data-analytics-metric={metric}>
      <div className="max-w-5xl mx-auto px-2 sm:px-4 py-8 tm-analytics-container tm-analytics-shell">
        <div className="tm-frame tm-reveal tm-analytics-frame space-y-6 p-3 sm:p-6">
          <div className="tm-analytics-toolbar flex flex-wrap items-center justify-between gap-3">
            <h1 className="sr-only">{copy.title}</h1>
            <div className="tm-analytics-intro tm-elegant-analytics-only" aria-hidden="true">
              <span className="tm-analytics-kicker">{copy.ledgerTitle}</span>
              <p className="tm-analytics-intro-copy">{copy.ledgerSubtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 tm-analytics-metric-control">
              <p className="text-xs text-amber-200/80 tm-analytics-metric-label">
                {metricLabel}
              </p>
              <div
                className="tm-segmented-control tm-analytics-metric-toggle"
                role="group"
                aria-label={copy.metricAria}
              >
                <button
                  type="button"
                  onClick={() => setMetric('xp')}
                  className={`tm-button tm-button-sm tm-segmented-item tm-analytics-metric-button ${
                    metric === 'xp' ? 'tm-button-gold is-selected' : 'tm-button-ghost'
                  }`}
                  aria-pressed={metric === 'xp'}
                >
                  XP
                </button>
                <button
                  type="button"
                  onClick={() => setMetric('tasks')}
                  className={`tm-button tm-button-sm tm-segmented-item tm-analytics-metric-button ${
                    metric === 'tasks' ? 'tm-button-gold is-selected' : 'tm-button-ghost'
                  }`}
                  aria-pressed={metric === 'tasks'}
                >
                  {copy.metricTitles.tasks}
                </button>
              </div>
            </div>
          </div>

          {loading ? (
            <p className="text-amber-200/80 tm-analytics-loading">{copy.loading}</p>
          ) : (
            <>
              <section className="tm-analytics-grid tm-analytics-grid-primary grid gap-4 md:grid-cols-2">
                <div className="tm-panel-soft tm-surface-inset tm-analytics-card tm-analytics-card--week space-y-3">
                  <div className="tm-analytics-card-header">
                    <div className="tm-analytics-card-heading">
                      <h2 className="tm-label tm-analytics-card-title">{copy.periods.week}</h2>
                      <p className="tm-analytics-card-meta tm-analytics-period-caption">
                        {weeklyPeakSummary}
                      </p>
                    </div>
                    <p className="tm-analytics-card-total tm-analytics-total">
                      {formatMetricTotal(weeklyTotal, metric, copy)}
                    </p>
                  </div>
                  <div className="tm-chart-with-axis">
                    <div className="tm-chart-axis" aria-hidden="true">
                      {weeklyAxis.ticks.map((tick) => (
                        <span key={`week-axis-${tick}`}>{formatAxisValue(tick)}</span>
                      ))}
                    </div>
                    <div className="tm-chart-surface">
                      <div className="tm-chart-grid" aria-hidden="true">
                        {weeklyAxis.ticks.map((tick) => (
                          <span key={`week-grid-${tick}`} className="tm-chart-grid-line" />
                        ))}
                      </div>
                    <div className="tm-chart">
                      {weeklySeries.map((point, index) => {
                        const value = toSafeValue(point.value);
                        const height = weeklyAxis.max ? (value / weeklyAxis.max) * 100 : 0;
                        const clampedHeight = Math.min(100, Math.max(0, height));
                        const label = formatWeekday(point.date, copy.dateLocale);
                        const valueLabel = formatMetricValue(value, metric, copy);
                        return (
                          <button
                            key={formatTooltipDate(point.date)}
                            type="button"
                            className={`tm-chart-bar${
                              index === weeklyActiveIndex ? ' tm-chart-bar-active' : ''
                            }${index === weeklyPeakIndex ? ' tm-chart-bar-peak' : ''}`}
                            aria-label={`${formatTooltipDate(point.date)}: ${valueLabel}`}
                            aria-pressed={index === weeklyActiveIndex}
                            onMouseEnter={() => setSelectedWeeklyIndex(index)}
                            onFocus={() => setSelectedWeeklyIndex(index)}
                            onClick={() => setSelectedWeeklyIndex(index)}
                          >
                            <div className="tm-chart-track">
                              <div className="tm-chart-fill" style={{ height: `${clampedHeight}%` }} />
                            </div>
                            <span className="tm-chart-value">{valueLabel}</span>
                            <span className="tm-chart-label">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                    </div>
                  </div>
                  {weeklyActivePoint ? (
                    <div className="tm-chart-selected tm-chart-selected-offset" role="status" aria-live="polite">
                      <span>{formatTooltipDate(weeklyActivePoint.date)}</span>
                      <strong>
                        {formatMetricValue(toSafeValue(weeklyActivePoint.value), metric, copy)}
                      </strong>
                    </div>
                  ) : null}
                </div>
                <div className="tm-panel-soft tm-surface-inset tm-analytics-card tm-analytics-card--month space-y-3">
                  <div className="tm-analytics-card-header">
                    <div className="tm-analytics-card-heading">
                      <h2 className="tm-label tm-analytics-card-title">{copy.periods.month}</h2>
                      <p className="tm-analytics-card-meta tm-analytics-period-caption">
                        {monthlyPeakSummary}
                      </p>
                    </div>
                    <p className="tm-analytics-card-total tm-analytics-total">
                      {formatMetricTotal(monthlyTotal, metric, copy)}
                    </p>
                  </div>
                  <div className="tm-chart-grid-layout">
                    <div className="tm-chart-axis" aria-hidden="true">
                      {monthlyAxis.ticks.map((tick) => (
                        <span key={`month-axis-${tick}`}>{formatAxisValue(tick)}</span>
                      ))}
                    </div>
                    <div
                      className="tm-line-chart"
                      role="group"
                      aria-label={copy.chartAria.month(metricTitle)}
                    >
                      <div className="tm-chart-grid" aria-hidden="true">
                        {monthlyAxis.ticks.map((tick) => (
                          <span key={`month-grid-${tick}`} className="tm-chart-grid-line" />
                        ))}
                      </div>
                      <svg
                        className="tm-line-chart-svg"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <LineChartGradientDefs period="month" />
                        {monthlyAreaPoints ? (
                          <polygon points={monthlyAreaPoints} className="tm-line-chart-area" />
                        ) : null}
                        {monthlyLinePoints ? (
                          <>
                            <polyline
                              points={monthlyLinePoints}
                              className="tm-line-chart-glow"
                              fill="none"
                              stroke="none"
                            />
                            <polyline points={monthlyLinePoints} className="tm-line-chart-line" />
                          </>
                        ) : null}
                        {monthlyActivePoint ? (
                          <line
                            x1={monthlyActivePoint.x}
                            x2={monthlyActivePoint.x}
                            y1={monthlyActivePoint.y}
                            y2={100}
                            className="tm-line-chart-guide"
                          />
                        ) : null}
                        {monthlyPlotPoints.map((point, index) => {
                          const valueLabel = formatMetricValue(point.safeValue, metric, copy);
                          return (
                            <g key={formatTooltipDate(point.date)}>
                              <circle
                                cx={point.x}
                                cy={point.y}
                                r={index === monthlyActiveIndex ? 1.55 : 1.05}
                                className={`tm-line-chart-dot${
                                  index === monthlyActiveIndex ? ' tm-line-chart-dot-active' : ''
                                }${index === monthlyPeakIndex ? ' tm-line-chart-dot-peak' : ''}`}
                              />
                              <title>{`${formatTooltipDate(point.date)}: ${valueLabel}`}</title>
                            </g>
                          );
                        })}
                      </svg>
                      <LineChartHotspots
                        points={monthlyPlotPoints}
                        activeIndex={monthlyActiveIndex}
                        onSelect={setSelectedMonthlyIndex}
                        metric={metric}
                        copy={copy}
                        granularity="day"
                      />
                    </div>
                    {monthlyActivePoint ? (
                      <div className="tm-line-chart-selected" role="status" aria-live="polite">
                        <span>{formatTooltipDate(monthlyActivePoint.date)}</span>
                        <strong>{formatMetricValue(monthlyActivePoint.safeValue, metric, copy)}</strong>
                      </div>
                    ) : null}
                    <div className="tm-line-chart-labels tm-line-chart-labels-month">
                      {monthlySeries.map((point, index) => {
                        const label = formatMonthDay(point.date);
                        const showLabel = index % 5 === 0 || index === monthlySeries.length - 1;
                        const value = toSafeValue(point.value);
                        return (
                          <span
                            key={`label-${formatTooltipDate(point.date)}`}
                            className="tm-chart-label tm-line-chart-label"
                            title={`${formatTooltipDate(point.date)}: ${formatMetricValue(
                              value,
                              metric,
                              copy
                            )}`}
                          >
                            {showLabel ? label : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
              <section className="tm-analytics-grid tm-analytics-grid-secondary grid gap-4 md:grid-cols-2">
                <div className="tm-panel-soft tm-surface-inset tm-analytics-card tm-analytics-card--quarter space-y-3">
                  <div className="tm-analytics-card-header">
                    <div className="tm-analytics-card-heading">
                      <h2 className="tm-label tm-analytics-card-title">{copy.periods.quarter}</h2>
                      <p className="tm-analytics-card-meta tm-analytics-period-caption">
                        {quarterPeakSummary}
                      </p>
                    </div>
                    <p className="tm-analytics-card-total tm-analytics-total">
                      {formatMetricTotal(quarterTotal, metric, copy)}
                    </p>
                  </div>
                  <div className="tm-chart-grid-layout">
                    <div className="tm-chart-axis" aria-hidden="true">
                      {quarterAxis.ticks.map((tick) => (
                        <span key={`quarter-axis-${tick}`}>{formatAxisValue(tick)}</span>
                      ))}
                    </div>
                    <div
                      className="tm-line-chart"
                      role="group"
                      aria-label={copy.chartAria.quarter(metricTitle)}
                    >
                      <div className="tm-chart-grid" aria-hidden="true">
                        {quarterAxis.ticks.map((tick) => (
                          <span key={`quarter-grid-${tick}`} className="tm-chart-grid-line" />
                        ))}
                      </div>
                      <svg
                        className="tm-line-chart-svg"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <LineChartGradientDefs period="quarter" />
                        {quarterAreaPoints ? (
                          <polygon points={quarterAreaPoints} className="tm-line-chart-area" />
                        ) : null}
                        {quarterLinePoints ? (
                          <>
                            <polyline
                              points={quarterLinePoints}
                              className="tm-line-chart-glow"
                              fill="none"
                              stroke="none"
                            />
                            <polyline points={quarterLinePoints} className="tm-line-chart-line" />
                          </>
                        ) : null}
                        {quarterActivePoint ? (
                          <line
                            x1={quarterActivePoint.x}
                            x2={quarterActivePoint.x}
                            y1={quarterActivePoint.y}
                            y2={100}
                            className="tm-line-chart-guide"
                          />
                        ) : null}
                        {quarterPlotPoints.map((point, index) => {
                          const valueLabel = formatMetricValue(point.safeValue, metric, copy);
                          return (
                            <g key={formatMonthTooltip(point.date)}>
                              <circle
                                cx={point.x}
                                cy={point.y}
                                r={index === quarterActiveIndex ? 1.55 : 1.05}
                                className={`tm-line-chart-dot${
                                  index === quarterActiveIndex ? ' tm-line-chart-dot-active' : ''
                                }${index === quarterPeakIndex ? ' tm-line-chart-dot-peak' : ''}`}
                              />
                              <title>{`${formatMonthTooltip(point.date)}: ${valueLabel}`}</title>
                            </g>
                          );
                        })}
                      </svg>
                      <LineChartHotspots
                        points={quarterPlotPoints}
                        activeIndex={quarterActiveIndex}
                        onSelect={setSelectedQuarterIndex}
                        metric={metric}
                        copy={copy}
                        granularity="month"
                      />
                    </div>
                    {quarterActivePoint ? (
                      <div className="tm-line-chart-selected" role="status" aria-live="polite">
                        <span>{formatMonthTooltip(quarterActivePoint.date)}</span>
                        <strong>{formatMetricValue(quarterActivePoint.safeValue, metric, copy)}</strong>
                      </div>
                    ) : null}
                    <div className="tm-line-chart-labels tm-line-chart-labels-quarter">
                      {quarterSeries.map((point) => {
                        const value = toSafeValue(point.value);
                        return (
                          <span
                            key={`quarter-label-${formatMonthTooltip(point.date)}`}
                            className="tm-chart-label tm-line-chart-label"
                            title={`${formatMonthTooltip(point.date)}: ${formatMetricValue(
                              value,
                              metric,
                              copy
                            )}`}
                          >
                            {formatMonthLabel(point.date, copy.dateLocale)}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="tm-panel-soft tm-surface-inset tm-analytics-card tm-analytics-card--year space-y-3">
                  <div className="tm-analytics-card-header">
                    <div className="tm-analytics-card-heading">
                      <h2 className="tm-label tm-analytics-card-title">{copy.periods.year}</h2>
                      <p className="tm-analytics-card-meta tm-analytics-period-caption">
                        {yearPeakSummary}
                      </p>
                    </div>
                    <p className="tm-analytics-card-total tm-analytics-total">
                      {formatMetricTotal(yearTotal, metric, copy)}
                    </p>
                  </div>
                  <div className="tm-chart-grid-layout">
                    <div className="tm-chart-axis" aria-hidden="true">
                      {yearAxis.ticks.map((tick) => (
                        <span key={`year-axis-${tick}`}>{formatAxisValue(tick)}</span>
                      ))}
                    </div>
                    <div
                      className="tm-line-chart"
                      role="group"
                      aria-label={copy.chartAria.year(metricTitle)}
                    >
                      <div className="tm-chart-grid" aria-hidden="true">
                        {yearAxis.ticks.map((tick) => (
                          <span key={`year-grid-${tick}`} className="tm-chart-grid-line" />
                        ))}
                      </div>
                      <svg
                        className="tm-line-chart-svg"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <LineChartGradientDefs period="year" />
                        {yearAreaPoints ? (
                          <polygon points={yearAreaPoints} className="tm-line-chart-area" />
                        ) : null}
                        {yearLinePoints ? (
                          <>
                            <polyline
                              points={yearLinePoints}
                              className="tm-line-chart-glow"
                              fill="none"
                              stroke="none"
                            />
                            <polyline points={yearLinePoints} className="tm-line-chart-line" />
                          </>
                        ) : null}
                        {yearActivePoint ? (
                          <line
                            x1={yearActivePoint.x}
                            x2={yearActivePoint.x}
                            y1={yearActivePoint.y}
                            y2={100}
                            className="tm-line-chart-guide"
                          />
                        ) : null}
                        {yearPlotPoints.map((point, index) => {
                          const valueLabel = formatMetricValue(point.safeValue, metric, copy);
                          return (
                            <g key={formatMonthTooltip(point.date)}>
                              <circle
                                cx={point.x}
                                cy={point.y}
                                r={index === yearActiveIndex ? 1.55 : 1.05}
                                className={`tm-line-chart-dot${
                                  index === yearActiveIndex ? ' tm-line-chart-dot-active' : ''
                                }${index === yearPeakIndex ? ' tm-line-chart-dot-peak' : ''}`}
                              />
                              <title>{`${formatMonthTooltip(point.date)}: ${valueLabel}`}</title>
                            </g>
                          );
                        })}
                      </svg>
                      <LineChartHotspots
                        points={yearPlotPoints}
                        activeIndex={yearActiveIndex}
                        onSelect={setSelectedYearIndex}
                        metric={metric}
                        copy={copy}
                        granularity="month"
                      />
                    </div>
                    {yearActivePoint ? (
                      <div className="tm-line-chart-selected" role="status" aria-live="polite">
                        <span>{formatMonthTooltip(yearActivePoint.date)}</span>
                        <strong>{formatMetricValue(yearActivePoint.safeValue, metric, copy)}</strong>
                      </div>
                    ) : null}
                    <div className="tm-line-chart-labels tm-line-chart-labels-year">
                      {yearSeries.map((point, index) => {
                        const value = toSafeValue(point.value);
                        const showLabel =
                          yearSeries.length <= 6 ||
                          index % 3 === 0 ||
                          index === yearSeries.length - 1;
                        return (
                          <span
                            key={`year-label-${formatMonthTooltip(point.date)}`}
                            className="tm-chart-label tm-line-chart-label"
                            title={`${formatMonthTooltip(point.date)}: ${formatMetricValue(
                              value,
                              metric,
                              copy
                            )}`}
                          >
                            {showLabel ? formatMonthNumber(point.date) : ''}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              <section className="tm-panel-soft tm-surface-inset tm-analytics-card tm-analytics-ranking space-y-3">
                <div className="tm-analytics-card-header">
                  <div className="tm-analytics-card-heading">
                    <h2 className="tm-label tm-analytics-card-title">{copy.topByValue}</h2>
                    <p className="tm-analytics-period-caption tm-elegant-analytics-only">
                      {copy.rankingSubtitle}
                    </p>
                  </div>
                  <p className="text-xs text-amber-200/80 tm-analytics-total tm-analytics-ranking-count">
                    {topTasks.length ? copy.topCount(topTasks.length) : copy.noTasks}
                  </p>
                </div>
                {topTasks.length === 0 ? (
                  <p className="text-amber-200/70 text-sm tm-analytics-empty">
                    {copy.noTasks}
                  </p>
                ) : (
                  <div
                    className="tm-analytics-ranking-table tm-analytics-top-list"
                    role="table"
                    aria-label={copy.rankingAria}
                  >
                    <div
                      className="tm-analytics-ranking-head tm-elegant-analytics-only"
                      role="row"
                    >
                      <span role="columnheader">{copy.rankingColumns.index}</span>
                      <span role="columnheader">{copy.rankingColumns.task}</span>
                      <span role="columnheader">{copy.rankingColumns.value}</span>
                    </div>
                    {topTasks.map(({ task, value }, index) => (
                      <div
                        key={task.id}
                        className="tm-analytics-ranking-row tm-analytics-top-row"
                        role="row"
                        style={
                          {
                            '--tm-analytics-row-fill':
                              `${Math.max(5, (Math.max(0, value) / topTaskMax) * 100)}%`
                          } as CSSProperties
                        }
                      >
                        <span
                          className="tm-analytics-ranking-index tm-elegant-analytics-only"
                          role="cell"
                        >
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span
                          className="tm-analytics-ranking-task tm-analytics-top-title"
                          role="cell"
                        >
                          <span className="text-amber-50 font-semibold">{task.title}</span>
                        </span>
                        <span
                          className="tm-pill tm-chip tm-chip-xp tm-analytics-xp-chip tm-analytics-ranking-value"
                          role="cell"
                        >
                          {value} XP
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
