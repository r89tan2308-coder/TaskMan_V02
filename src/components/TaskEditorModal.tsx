import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from './useModalFocus';
import { useTaskEditorViewport } from './useTaskEditorViewport';
import type { Project } from '../entities/project/types';
import type {
  AllowedWeekday,
  Periodicity,
  Rarity,
  Task,
  TaskBucket,
  TaskChecklistItem
} from '../entities/task/types';
import {
  ALL_ALLOWED_WEEKDAYS,
  WEEKDAY_WEEKENDS,
  WEEKDAY_WORKDAYS,
  normalizeAllowedWeekdays
} from '../entities/task/weekdays';
import { createProject } from '../services/projectsService';
import { createTaskWithUndo, MissingProjectError, TaskConflictError, type TaskUndo, updateTask } from '../services/tasksService';
import { assertRestoreVersion, readRestoreVersion, RestoreConflictError } from '../services/restoreVersion';
import { db } from '../db';
import { emitElegantSound } from '../features/elegant/elegantSoundEvents';
import { DEFAULT_TASK_XP, resolveTaskXpOverrideForSave, xpForTask } from '../logic/xp';
import { useLocale, type AppLocale } from '../i18n/appLocale';
import { NavigationGuard } from '../navigation';
import { showAppAlert, showAppConfirm } from './AppDialog';
import { TemplatePanel } from './TemplatePanel';
import { instantiateTask, templateTask } from '../services/templatesService';

const MAX_TASK_TITLE_LENGTH = 120;
const PROGRESS_STEP = 5;
const NEW_PROJECT_OPTION_VALUE = '__new__';

const TODAY_QUEUE_TABS: TaskBucket[] = ['today', 'inbox', 'next', 'backlog'];

type TaskEditorMode = 'create' | 'edit';
type EditorChip = 'project' | 'repeat' | 'checklist' | 'deadline' | 'progress' | 'skills' | 'comment' | 'reward';

const TASK_EDITOR_COPY = {
  ru: {
    editTitle: 'Редактировать задачу',
    createTitle: 'Новая задача',
    titleLabel: 'Название',
    titlePlaceholder: 'Например: Сделать тренировку',
    queue: 'Очередь',
    rarity: 'Редкость',
    value: 'Ценность',
    queueLabels: {
      today: 'Сегодня',
      inbox: 'Входящие',
      next: 'Далее',
      backlog: 'Запас'
    },
    rarityLabels: {
      common: 'Обычная',
      rare: 'Редкая',
      epic: 'Эпическая',
      legendary: 'Легендарная'
    },
    periodicityLabels: {
      daily: 'Ежедневно',
      weekly: 'Раз в неделю',
      'one-time': 'Разово',
      monthly: 'Раз в месяц',
      yearly: 'Раз в год'
    },
    chipLabels: {
      project: 'Проект',
      repeat: 'Повтор',
      checklist: 'Чеклист',
      deadline: 'Срок',
      progress: 'Прогресс',
      skills: 'Навыки',
      comment: 'Коммент',
      reward: 'После'
    },
    yes: 'есть',
    no: 'нет',
    draft: 'черновик',
    new: 'Новый',
    noProject: 'Без проекта',
    newProject: '+ Новый проект',
    projectTitle: 'Название проекта',
    projectTitlePlaceholder: 'Например: Подготовка к отпуску',
    projectDescription: 'Описание проекта',
    projectDescriptionPlaceholder: 'Коротко: что сюда входит',
    periodicity: 'Периодичность',
    quota: 'Квота',
    quotaPlaceholder: 'Например: 3',
    quotaInvalid: 'Введите целое число от 1 до 9 007 199 254 740 991 или оставьте поле пустым.',
    quotaPeriod: 'Период квоты',
    week: 'Неделя',
    month: 'Месяц',
    weekdays: 'Дни выполнения',
    anyDay: 'Любой день',
    workdays: 'Будни',
    weekends: 'Выходные',
    weekdayHint: 'Оставь без выбора, если задачу можно делать в любой день.',
    weekdayShortLabels: {
      1: 'Пн',
      2: 'Вт',
      3: 'Ср',
      4: 'Чт',
      5: 'Пт',
      6: 'Сб',
      7: 'Вс'
    } satisfies Record<AllowedWeekday, string>,
    checklistItems: (count: number) => `${count} пунктов`,
    noChecklistItems: 'Пунктов пока нет.',
    checklistNewItems: 'Новые пункты, по одному на строку',
    checklistPlaceholder: '- купить продукты\n- приготовить ужин',
    add: 'Добавить',
    remove: 'Удалить',
    deadline: 'Срок',
    trackProgress: 'Отслеживать прогресс',
    progressHint: 'Включи, если задаче нужен процент выполнения.',
    skills: 'Навыки',
    skillsPlaceholder: 'Например: Готовка, Excel',
    commaSeparated: 'Через запятую.',
    comment: 'Комментарий',
    commentPlaceholder: 'Например: детали, на что обратить внимание',
    personalReward: 'Личная награда',
    personalRewardPlaceholder: 'Например: кофе, мультик, 20 минут игры',
    contextProject: (title: string) => `Проект: ${title}`,
    extraOptionsAria: 'Дополнительные параметры задачи',
    cancel: 'Отмена',
    discardPrompt: 'Закрыть редактор задачи? Несохранённые изменения будут потеряны.',
    discard: 'Выйти без сохранения',
    keepEditing: 'Продолжить редактирование',
    saving: 'Сохранение...',
    save: 'Сохранить',
    create: 'Создать',
    projectTitleRequired: 'Введите название проекта.',
    conflict: 'Задача изменена или удалена в другой вкладке. Ваши правки остались в редакторе. Скопируйте нужный текст перед повторным открытием задачи.',
    restored: 'Данные восстановлены в другой вкладке. Черновик остался в редакторе. Скопируйте нужный текст и откройте задачу заново.',
    missingProject: 'Проект больше не существует. Черновик остался в редакторе. Выберите другой проект или скопируйте текст и обновите страницу.',
    saveFailed: 'Не удалось сохранить задачу.'
  },
  en: {
    editTitle: 'Edit Task',
    createTitle: 'New Task',
    titleLabel: 'Title',
    titlePlaceholder: 'Example: Do a workout',
    queue: 'Queue',
    rarity: 'Rarity',
    value: 'Value',
    queueLabels: {
      today: 'Today',
      inbox: 'Inbox',
      next: 'Next',
      backlog: 'Backlog'
    },
    rarityLabels: {
      common: 'Common',
      rare: 'Rare',
      epic: 'Epic',
      legendary: 'Legendary'
    },
    periodicityLabels: {
      daily: 'Daily',
      weekly: 'Weekly',
      'one-time': 'One-time',
      monthly: 'Monthly',
      yearly: 'Yearly'
    },
    chipLabels: {
      project: 'Project',
      repeat: 'Repeat',
      checklist: 'Checklist',
      deadline: 'Due',
      progress: 'Progress',
      skills: 'Skills',
      comment: 'Comment',
      reward: 'After'
    },
    yes: 'yes',
    no: 'none',
    draft: 'draft',
    new: 'New',
    noProject: 'No project',
    newProject: '+ New project',
    projectTitle: 'Project title',
    projectTitlePlaceholder: 'Example: Vacation prep',
    projectDescription: 'Project description',
    projectDescriptionPlaceholder: 'Shortly: what belongs here',
    periodicity: 'Periodicity',
    quota: 'Quota',
    quotaPlaceholder: 'Example: 3',
    quotaInvalid: 'Enter a whole number from 1 to 9,007,199,254,740,991 or leave the field empty.',
    quotaPeriod: 'Quota period',
    week: 'Week',
    month: 'Month',
    weekdays: 'Allowed days',
    anyDay: 'Any day',
    workdays: 'Workdays',
    weekends: 'Weekends',
    weekdayHint: 'Leave empty if the task can be done on any day.',
    weekdayShortLabels: {
      1: 'Mon',
      2: 'Tue',
      3: 'Wed',
      4: 'Thu',
      5: 'Fri',
      6: 'Sat',
      7: 'Sun'
    } satisfies Record<AllowedWeekday, string>,
    checklistItems: (count: number) => `${count} item${count === 1 ? '' : 's'}`,
    noChecklistItems: 'No items yet.',
    checklistNewItems: 'New items, one per line',
    checklistPlaceholder: '- buy groceries\n- cook dinner',
    add: 'Add',
    remove: 'Remove',
    deadline: 'Due date',
    trackProgress: 'Track progress',
    progressHint: 'Enable this when the task needs a completion percentage.',
    skills: 'Skills',
    skillsPlaceholder: 'Example: Cooking, Excel',
    commaSeparated: 'Comma-separated.',
    comment: 'Comment',
    commentPlaceholder: 'Example: details, what to pay attention to',
    personalReward: 'Personal reward',
    personalRewardPlaceholder: 'For example: coffee, cartoon, 20 minutes of gaming',
    contextProject: (title: string) => `Project: ${title}`,
    extraOptionsAria: 'Additional task options',
    cancel: 'Cancel',
    discardPrompt: 'Close the task editor? Unsaved changes will be lost.',
    discard: 'Leave without saving',
    keepEditing: 'Keep editing',
    saving: 'Saving...',
    save: 'Save',
    create: 'Create',
    projectTitleRequired: 'Enter a project title.',
    conflict: 'This task changed or was deleted in another tab. Your edits are still in the editor. Copy any text you need before reopening the task.',
    restored: 'Data was restored in another tab. Your draft is still in the editor. Copy any text you need and reopen the task.',
    missingProject: 'The project no longer exists. Your draft is still in the editor. Choose another project or copy the text and reload.',
    saveFailed: 'Failed to save task.'
  }
} satisfies Record<AppLocale, unknown>;

type TaskEditorCopy = (typeof TASK_EDITOR_COPY)[AppLocale];

const clampProgressValue = (value: number) => Math.min(100, Math.max(0, value));

const normalizeProgressValue = (value: number) => {
  if (!Number.isFinite(value)) return 0;
  const clamped = clampProgressValue(value);
  return Math.round(clamped / PROGRESS_STEP) * PROGRESS_STEP;
};

const getPortalThemeClassName = () => {
  if (typeof document === 'undefined') return '';
  const appRoot = document.querySelector('.tm-app');
  if (appRoot?.classList.contains('tm-theme-studio3d')) return 'tm-theme-studio3d';
  if (appRoot?.classList.contains('tm-theme-instrument')) return 'tm-theme-instrument';
  if (appRoot?.classList.contains('tm-theme-classic')) return 'tm-theme-classic';
  if (appRoot?.classList.contains('tm-theme-elegant')) return 'tm-theme-elegant';
  if (appRoot?.classList.contains('tm-theme-hud')) return 'tm-theme-hud';
  if (appRoot?.classList.contains('tm-theme-vault')) return 'tm-theme-vault';
  return appRoot?.classList.contains('tm-theme-handwritten') ? 'tm-theme-handwritten' : '';
};

const pad2 = (value: number) => value.toString().padStart(2, '0');

const toLocalInputValue = (date: Date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;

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

const parseIsoDate = (value?: string) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
};

const normalizeSkillTags = (value: string) => {
  const tags = value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
  const uniqueTags = Array.from(new Set(tags));
  return uniqueTags.slice(0, 8);
};

const generateChecklistItemId = (): string => {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
  if (uuid) return uuid;
  const rand = Math.random().toString(16).slice(2);
  const time = Date.now().toString(16);
  return `${time}-${rand}-${Math.random().toString(16).slice(2, 10)}`;
};

const CHECKLIST_PREFIX_PATTERN = /^\s*(?:-|\d+\.)\s*/;

const parseChecklistInput = (value: string): TaskChecklistItem[] => {
  const lines = value.split(/\r?\n/);
  const items: TaskChecklistItem[] = [];
  for (const line of lines) {
    const text = line.trim().replace(CHECKLIST_PREFIX_PATTERN, '').trim();
    if (!text) continue;
    items.push({
      id: generateChecklistItemId(),
      text,
      done: false,
      order: items.length
    });
  }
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

const weekdaySelectionsEqual = (
  left: readonly AllowedWeekday[] | undefined,
  right: readonly AllowedWeekday[]
) =>
  Boolean(
    left &&
      left.length === right.length &&
      right.every((weekday, index) => left[index] === weekday)
  );

function TaskProgressControls({
  value,
  onChange,
  disabled
}: {
  value: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-2">
      <input
        type="range"
        min={0}
        max={100}
        step={PROGRESS_STEP}
        value={value}
        onChange={(event) => onChange(normalizeProgressValue(Number(event.target.value)))}
        className="tm-range"
        disabled={disabled}
      />
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={0}
          max={100}
          step={PROGRESS_STEP}
          value={value}
          onChange={(event) => onChange(normalizeProgressValue(Number(event.target.value)))}
          className="tm-input w-24 text-sm"
          disabled={disabled}
        />
        <span className="text-xs">%</span>
      </div>
    </div>
  );
}

function SkillTagsInput({
  value,
  onChange,
  suggestions,
  disabled,
  label,
  hint,
  placeholder,
  inputId
}: {
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  disabled?: boolean;
  label: string;
  hint: string;
  placeholder?: string;
  inputId?: string;
}) {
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
      <label className="block text-sm tm-label mb-1" htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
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
      <p className="text-xs text-amber-200/70">{hint}</p>
    </div>
  );
}

function WeekdaySelector({
  value,
  onChange,
  disabled,
  copy
}: {
  value?: AllowedWeekday[];
  onChange: (value: AllowedWeekday[] | undefined) => void;
  disabled?: boolean;
  copy: TaskEditorCopy;
}) {
  const normalizedValue = normalizeAllowedWeekdays(value);
  const weekdaySummary = normalizedValue
    ? normalizedValue.map((weekday) => copy.weekdayShortLabels[weekday]).join(', ')
    : copy.anyDay;

  const toggleWeekday = (weekday: AllowedWeekday) => {
    const current = normalizedValue ?? [];
    const next = current.includes(weekday)
      ? current.filter((item) => item !== weekday)
      : [...current, weekday];
    onChange(normalizeAllowedWeekdays(next));
  };

  return (
    <div className="tm-weekday-selector space-y-2">
      <div className="tm-weekday-selector-head flex items-center justify-between gap-3">
        <label className="block text-sm tm-label">{copy.weekdays}</label>
        <span className="text-xs text-amber-200/70">
          {weekdaySummary}
        </span>
      </div>
      <div className="tm-weekday-quick-row flex flex-wrap gap-2">
        <button
          type="button"
          className={`tm-button tm-button-sm ${
            normalizedValue ? 'tm-button-ghost' : 'tm-button-primary'
          }`}
          onClick={() => onChange(undefined)}
          disabled={disabled}
        >
          {copy.anyDay}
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
          {copy.workdays}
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
          {copy.weekends}
        </button>
      </div>
      <div className="tm-weekday-buttons flex flex-wrap gap-2">
        {ALL_ALLOWED_WEEKDAYS.map((numericWeekday) => {
          const label = copy.weekdayShortLabels[numericWeekday];
          const active = normalizedValue?.includes(numericWeekday) ?? false;
          return (
            <button
              key={numericWeekday}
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
      <p className="tm-weekday-hint text-xs text-amber-200/70">
        {copy.weekdayHint}
      </p>
    </div>
  );
}

export function TaskEditorModal({
  open,
  mode,
  task,
  onClose,
  onSaved,
  projects,
  skillOptions = [],
  modalTitle,
  defaultBucket = 'inbox',
  defaultDeadline,
  contextProject
}: {
  open: boolean;
  mode: TaskEditorMode;
  task?: Task | null;
  onClose: () => void;
  onSaved: (undo?: TaskUndo) => Promise<void>;
  projects: Project[];
  skillOptions?: string[];
  modalTitle?: string;
  defaultBucket?: TaskBucket;
  defaultDeadline?: string;
  contextProject?: Project | null;
}) {
  const { locale } = useLocale();
  const copy = TASK_EDITOR_COPY[locale];
  const isEditMode = mode === 'edit';
  const activeTask = task ?? null;
  const defaultDate = parseIsoDate(defaultDeadline);
  const initialDeadline = defaultDate ? toLocalInputValue(defaultDate) : '';
  const [title, setTitle] = useState('');
  const [bucket, setBucket] = useState<TaskBucket>(defaultBucket);
  const [rarity, setRarity] = useState<Rarity>('common');
  const [periodicity, setPeriodicity] = useState<Periodicity>('one-time');
  const [quotaCount, setQuotaCount] = useState('');
  const [quotaPer, setQuotaPer] = useState<'week' | 'month'>('week');
  const [value, setValue] = useState(DEFAULT_TASK_XP);
  const [comment, setComment] = useState('');
  const [completionReward, setCompletionReward] = useState('');
  const [checklistDraft, setChecklistDraft] = useState<TaskChecklistItem[]>([]);
  const [checklistAddInput, setChecklistAddInput] = useState('');
  const [deadlineInput, setDeadlineInput] = useState('');
  const [reminderInput, setReminderInput] = useState('');
  const [progressEnabled, setProgressEnabled] = useState(false);
  const [progressValue, setProgressValue] = useState(0);
  const [allowedWeekdays, setAllowedWeekdays] = useState<AllowedWeekday[] | undefined>(undefined);
  const [skillTagsInput, setSkillTagsInput] = useState('');
  const [projectSelection, setProjectSelection] = useState('');
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeChip, setActiveChip] = useState<EditorChip | null>(null);
  const savingRef = useRef(false);
  const usingTemplate = useRef(false);
  const restoreVersion = useRef<Promise<string | null | undefined>>();
  const dirtyRef = useRef(false);
  const navigationGuard = useContext(NavigationGuard);
  const valueChangedRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const titleInputId = useId();
  const bucketSelectId = useId();
  const raritySelectId = useId();
  const valueRangeId = useId();
  const projectSelectId = useId();
  const newProjectTitleInputId = useId();
  const newProjectDescriptionInputId = useId();
  const periodicitySelectId = useId();
  const quotaCountInputId = useId();
  const quotaPeriodSelectId = useId();
  const checklistAddInputId = useId();
  const deadlineInputId = useId();
  const progressEnabledInputId = useId();
  const skillsInputId = useId();
  const commentInputId = useId();
  const completionRewardInputId = useId();
  const portalThemeClassName = getPortalThemeClassName();
  const overlayRef = useTaskEditorViewport(
    open && (!isEditMode || Boolean(activeTask)) && portalThemeClassName === 'tm-theme-studio3d'
  );

  useEffect(() => {
    if (!open) return;
    dirtyRef.current = false;
    usingTemplate.current = false;
    if (isEditMode && activeTask) {
      setTitle(activeTask.title);
      setBucket(activeTask.bucket);
      setRarity(activeTask.rarity);
      setPeriodicity(activeTask.periodicity);
      setQuotaCount(activeTask.quota ? String(activeTask.quota.count === 0 ? 1 : activeTask.quota.count) : '');
      setQuotaPer(activeTask.quota?.per === 'month' ? 'month' : 'week');
      setValue(xpForTask(activeTask));
      setComment(activeTask.comment ?? '');
      setCompletionReward(activeTask.completionReward ?? '');
      const sortedChecklist = Array.isArray(activeTask.checklist)
        ? [...activeTask.checklist].sort((left, right) => left.order - right.order)
        : [];
      setChecklistDraft(
        sortedChecklist.map((item, index) => ({
          ...item,
          order: index
        }))
      );
      setChecklistAddInput('');
      const deadlineDate = parseIsoDate(activeTask.deadline);
      setDeadlineInput(deadlineDate ? toLocalInputValue(deadlineDate) : '');
      setReminderInput(
        typeof activeTask.reminder?.offsetMinutes === 'number'
          ? String(activeTask.reminder.offsetMinutes)
          : ''
      );
      setProgressEnabled(Boolean(activeTask.progressEnabled));
      setProgressValue(normalizeProgressValue(activeTask.progressValue ?? 0));
      setAllowedWeekdays(normalizeAllowedWeekdays(activeTask.allowedWeekdays));
      setSkillTagsInput(activeTask.skillTags?.join(', ') ?? '');
      setProjectSelection(contextProject?.id ?? activeTask.projectId ?? '');
      setNewProjectTitle('');
      setNewProjectDescription('');
      setSaving(false);
      setActiveChip(() => {
        if (Array.isArray(activeTask.checklist) && activeTask.checklist.length > 0) return 'checklist';
        if (activeTask.deadline) return 'deadline';
        if (activeTask.progressEnabled) return 'progress';
        if (activeTask.skillTags?.length) return 'skills';
        if (activeTask.comment?.trim()) return 'comment';
        if (activeTask.completionReward?.trim()) return 'reward';
        if (!contextProject && activeTask.projectId) return 'project';
        if (
          activeTask.periodicity !== 'one-time' ||
          activeTask.quota ||
          normalizeAllowedWeekdays(activeTask.allowedWeekdays)
        ) {
          return 'repeat';
        }
        return null;
      });
      valueChangedRef.current = false;
      savingRef.current = false;
      return;
    }

    setTitle('');
    setBucket(defaultBucket);
    setRarity('common');
    setPeriodicity('one-time');
    setQuotaCount('');
    setQuotaPer('week');
    setValue(DEFAULT_TASK_XP);
    setComment('');
    setCompletionReward('');
    setChecklistDraft([]);
    setChecklistAddInput('');
    setDeadlineInput(initialDeadline);
    setReminderInput('');
    setProgressEnabled(false);
    setProgressValue(0);
    setAllowedWeekdays(undefined);
    setSkillTagsInput('');
    setProjectSelection(contextProject?.id ?? '');
    setNewProjectTitle('');
    setNewProjectDescription('');
    setSaving(false);
    setActiveChip(initialDeadline ? 'deadline' : null);
    savingRef.current = false;
    valueChangedRef.current = false;
  }, [activeTask, contextProject?.id, defaultBucket, initialDeadline, isEditMode, open]);

  useEffect(() => {
    if (open) restoreVersion.current = readRestoreVersion().catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (!open || !navigationGuard) return;
    navigationGuard.current = () => {
      if (savingRef.current) return false;
      return !dirtyRef.current || showAppConfirm({
        message: copy.discardPrompt,
        confirmLabel: copy.discard,
        cancelLabel: copy.keepEditing,
        tone: 'danger'
      });
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      navigationGuard.current = null;
    };
  }, [open, navigationGuard, copy]);

  useModalFocus(dialogRef, open && (!isEditMode || Boolean(activeTask)), () => {
    if (!savingRef.current) onClose();
  });

  if (!open) return null;
  if (isEditMode && !activeTask) return null;

  const projectOptions = projects.filter((project) => project.status !== 'archived');
  const resolvedTitle =
    locale === 'ru' && modalTitle ? modalTitle : isEditMode ? copy.editTitle : copy.createTitle;

  const addChecklistItems = () => {
    const parsed = parseChecklistInput(checklistAddInput);
    if (parsed.length === 0) return;
    setChecklistDraft((prev) => {
      const merged = [...prev, ...parsed];
      return merged.map((item, index) => ({ ...item, order: index }));
    });
    setChecklistAddInput('');
  };

  const updateChecklistItemText = (itemId: string, text: string) => {
    setChecklistDraft((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, text } : item))
    );
  };

  const toggleChecklistItemDone = (itemId: string) => {
    setChecklistDraft((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, done: !item.done } : item))
    );
  };

  const removeChecklistItem = (itemId: string) => {
    setChecklistDraft((prev) =>
      prev
        .filter((item) => item.id !== itemId)
        .map((item, index) => ({ ...item, order: index }))
    );
  };

  const normalizeChecklistDraft = (items: TaskChecklistItem[]) =>
    items
      .map((item) => ({ ...item, text: item.text.trim() }))
      .filter((item) => item.text.length > 0)
      .map((item, index) => ({ ...item, order: index }));

  const resolveProjectId = async () => {
    if (contextProject) return contextProject.id;
    if (projectSelection !== NEW_PROJECT_OPTION_VALUE) {
      return projectSelection || undefined;
    }
    const trimmedProjectTitle = newProjectTitle.trim();
    if (!trimmedProjectTitle) {
      throw new Error(copy.projectTitleRequired);
    }
    return createProject({
      title: trimmedProjectTitle,
      description: newProjectDescription.trim() ? newProjectDescription.trim() : undefined
    });
  };

  const trimmedQuota = quotaCount.trim();
  const parsedQuotaCount = trimmedQuota ? Number(trimmedQuota) : undefined;
  const invalidQuota = parsedQuotaCount !== undefined && (
    !/^\d+$/.test(trimmedQuota) || !Number.isSafeInteger(parsedQuotaCount) || parsedQuotaCount < 1
  );

  const readFields = () => {
    const trimmedTitle = title.trim().slice(0, MAX_TASK_TITLE_LENGTH);
    if (!trimmedTitle || savingRef.current) return;
    if (invalidQuota) {
      setActiveChip('repeat');
      requestAnimationFrame(() => document.getElementById(quotaCountInputId)?.focus());
      return;
    }

    const checklist = normalizeChecklistDraft([...checklistDraft, ...parseChecklistInput(checklistAddInput)]);
    const skillTags = normalizeSkillTags(skillTagsInput);
    const weekdays = normalizeAllowedWeekdays(allowedWeekdays);
    return {
      title: trimmedTitle, bucket, rarity,
      periodicity: periodicity === 'one-time' && weekdays ? 'daily' as const : periodicity,
      quota: parsedQuotaCount === undefined ? undefined : { count: parsedQuotaCount, per: quotaPer },
      xpOverride: resolveTaskXpOverrideForSave(activeTask?.xpOverride, value, !isEditMode || valueChangedRef.current),
      comment: comment.trim() || undefined,
      completionReward: completionReward.trim() || undefined,
      checklist: checklist.length ? checklist : undefined,
      skillTags: skillTags.length ? skillTags : undefined,
      allowedWeekdays: weekdays,
      progressEnabled
    };
  };

  const submit = async () => {
    const draft = readFields();
    if (!draft) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const deadlineDate = parseLocalDateTime(deadlineInput.trim());
      const deadline = deadlineDate ? deadlineDate.toISOString() : undefined;
      const reminderRaw = reminderInput.trim();
      const reminderMinutes = reminderRaw === '' ? null : Number(reminderRaw);
      const reminder =
        deadline &&
        reminderMinutes !== null &&
        Number.isFinite(reminderMinutes) &&
        reminderMinutes >= 0
          ? { offsetMinutes: Math.trunc(reminderMinutes) }
          : undefined;
      const expectedVersion = await restoreVersion.current;
      if (expectedVersion === undefined) throw new Error(copy.saveFailed);
      // A conflict must also roll back a new project created from this editor.
      const undo = await db.transaction('rw', [db.tasks, db.projects, db.appMeta], async () => {
        await assertRestoreVersion(expectedVersion);
        const fields = {
          ...draft,
          deadline,
          reminder,
          projectId: await resolveProjectId(),
          progressValue: progressEnabled ? normalizeProgressValue(progressValue) : activeTask?.progressValue
        };
        if (isEditMode && activeTask) return updateTask(activeTask, fields);
        return (await createTaskWithUndo(fields, { allowDuplicate: usingTemplate.current })).undo;
      });

      await onSaved(undo);
      emitElegantSound({ type: 'confirm' });
      onClose();
    } catch (error) {
      // Refreshing the parent can unmount a removed project's open editor and lose its draft.
      if (error instanceof RestoreConflictError) {
        await showAppAlert(copy.restored);
      } else if (error instanceof MissingProjectError) {
        await showAppAlert(copy.missingProject);
      } else if (error instanceof TaskConflictError) {
        await onSaved();
        await showAppAlert(copy.conflict);
      } else {
        await showAppAlert(error instanceof Error ? error.message : copy.saveFailed);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleAllowedWeekdaysChange = (value: AllowedWeekday[] | undefined) => {
    const normalized = normalizeAllowedWeekdays(value);
    dirtyRef.current = true;
    setAllowedWeekdays(normalized);
    if (normalized && periodicity === 'one-time') {
      setPeriodicity('daily');
    }
  };

  const selectedProject = projectOptions.find((project) => project.id === projectSelection);
  const normalizedAllowedWeekdaySelection = normalizeAllowedWeekdays(allowedWeekdays);
  const effectivePeriodicity =
    periodicity === 'one-time' && normalizedAllowedWeekdaySelection ? 'daily' : periodicity;
  const skillTagCount = normalizeSkillTags(skillTagsInput).length;
  const repeatFilled =
    effectivePeriodicity !== 'one-time' ||
    quotaCount.trim().length > 0 ||
    Boolean(normalizedAllowedWeekdaySelection);
  const projectFilled =
    projectSelection === NEW_PROJECT_OPTION_VALUE
      ? newProjectTitle.trim().length > 0
      : projectSelection.length > 0;
  const checklistFilled =
    checklistDraft.length > 0 || checklistAddInput.trim().length > 0;
  const deadlineFilled = deadlineInput.trim().length > 0;
  const progressFilled = progressEnabled;
  const skillsFilled = skillTagCount > 0;
  const commentFilled = comment.trim().length > 0;
  const rewardFilled = completionReward.trim().length > 0;

  const editorChips: Array<{
    id: EditorChip;
    label: string;
    summary: string;
    filled: boolean;
  }> = [
    ...(!contextProject
      ? [
          {
            id: 'project' as const,
            label: copy.chipLabels.project,
            summary:
              projectSelection === NEW_PROJECT_OPTION_VALUE
                ? newProjectTitle.trim() || copy.new
                : selectedProject?.title ?? copy.noProject,
            filled: projectFilled
          }
        ]
      : []),
    {
      id: 'comment',
      label: copy.chipLabels.comment,
      summary: commentFilled ? copy.yes : copy.no,
      filled: commentFilled
    },
    {
      id: 'reward',
      label: copy.chipLabels.reward,
      summary: rewardFilled ? completionReward.trim() : copy.no,
      filled: rewardFilled
    },
    {
      id: 'repeat',
      label: copy.chipLabels.repeat,
      summary: repeatFilled ? copy.periodicityLabels[effectivePeriodicity] : copy.periodicityLabels['one-time'],
      filled: repeatFilled
    },
    {
      id: 'checklist',
      label: copy.chipLabels.checklist,
      summary: checklistDraft.length > 0 ? `${checklistDraft.length}` : checklistAddInput.trim() ? copy.draft : copy.no,
      filled: checklistFilled
    },
    {
      id: 'deadline',
      label: copy.chipLabels.deadline,
      summary: deadlineInput ? copy.yes : copy.no,
      filled: deadlineFilled
    },
    {
      id: 'progress',
      label: copy.chipLabels.progress,
      summary: progressEnabled ? `${progressValue}%` : copy.no,
      filled: progressFilled
    },
    {
      id: 'skills',
      label: copy.chipLabels.skills,
      summary: skillTagCount > 0 ? `${skillTagCount}` : copy.no,
      filled: skillsFilled
    }
  ];

  const renderActiveChipPanel = () => {
    switch (activeChip) {
      case 'project':
        return contextProject ? null : (
          <div className="space-y-3">
            <div>
              <label className="block text-sm tm-label mb-1" htmlFor={projectSelectId}>{copy.chipLabels.project}</label>
              <select
                id={projectSelectId}
                value={projectSelection}
                onChange={(event) => setProjectSelection(event.target.value)}
                className="tm-select"
                disabled={saving}
              >
                <option value="">{copy.noProject}</option>
                {projectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
                <option value={NEW_PROJECT_OPTION_VALUE}>{copy.newProject}</option>
              </select>
            </div>
            {projectSelection === NEW_PROJECT_OPTION_VALUE ? (
              <div className="tm-editor-subpanel space-y-3">
                <div>
                  <label className="block text-xs tm-label mb-1" htmlFor={newProjectTitleInputId}>{copy.projectTitle}</label>
                  <input
                    id={newProjectTitleInputId}
                    value={newProjectTitle}
                    onChange={(event) => setNewProjectTitle(event.target.value)}
                    className="tm-input"
                    placeholder={copy.projectTitlePlaceholder}
                    disabled={saving}
                  />
                </div>
                <div>
                  <label className="block text-xs tm-label mb-1" htmlFor={newProjectDescriptionInputId}>{copy.projectDescription}</label>
                  <textarea
                    id={newProjectDescriptionInputId}
                    value={newProjectDescription}
                    onChange={(event) => setNewProjectDescription(event.target.value)}
                    className="tm-input"
                    rows={2}
                    placeholder={copy.projectDescriptionPlaceholder}
                    disabled={saving}
                  />
                </div>
              </div>
            ) : null}
          </div>
        );
      case 'repeat':
        return (
          <div className="space-y-3">
            <div className="tm-editor-repeat-grid">
              <div className="sm:col-span-1">
                <label className="block text-sm tm-label mb-1" htmlFor={periodicitySelectId}>{copy.periodicity}</label>
                <select
                  id={periodicitySelectId}
                  value={periodicity}
                  onChange={(event) => setPeriodicity(event.target.value as Periodicity)}
                  className="tm-select"
                  disabled={saving}
                >
                  {(Object.keys(copy.periodicityLabels) as Periodicity[]).map((item) => (
                    <option key={item} value={item}>
                      {copy.periodicityLabels[item]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm tm-label mb-1" htmlFor={quotaCountInputId}>{copy.quota}</label>
                <input
                  id={quotaCountInputId}
                  type="text"
                  inputMode="numeric"
                  aria-invalid={invalidQuota || undefined}
                  aria-describedby={invalidQuota ? `${quotaCountInputId}-error` : undefined}
                  value={quotaCount}
                  onChange={(event) => setQuotaCount(event.target.value)}
                  className="tm-input"
                  placeholder={copy.quotaPlaceholder}
                  disabled={saving}
                />
                {invalidQuota && (
                  <p id={`${quotaCountInputId}-error`} className="mt-1 text-sm" role="alert">
                    {copy.quotaInvalid}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm tm-label mb-1" htmlFor={quotaPeriodSelectId}>{copy.quotaPeriod}</label>
                <select
                  id={quotaPeriodSelectId}
                  value={quotaPer}
                  onChange={(event) => setQuotaPer(event.target.value as 'week' | 'month')}
                  className="tm-select"
                  disabled={saving}
                >
                  <option value="week">{copy.week}</option>
                  <option value="month">{copy.month}</option>
                </select>
              </div>
            </div>
            <WeekdaySelector
              value={allowedWeekdays}
              onChange={handleAllowedWeekdaysChange}
              disabled={saving}
              copy={copy}
            />
          </div>
        );
      case 'checklist':
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="tm-label text-sm">{copy.chipLabels.checklist}</p>
              <span className="text-xs text-amber-200/70">{copy.checklistItems(checklistDraft.length)}</span>
            </div>
            {checklistDraft.length > 0 ? (
              <div className="space-y-2">
                {checklistDraft.map((item) => (
                  <div key={item.id} className="tm-editor-checklist-row">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => toggleChecklistItemDone(item.id)}
                      className="mt-1 h-4 w-4 accent-amber-500"
                      disabled={saving}
                    />
                    <input
                      value={item.text}
                      onChange={(event) => updateChecklistItemText(item.id, event.target.value)}
                      className="tm-input flex-1 text-sm"
                      disabled={saving}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        dirtyRef.current = true;
                        removeChecklistItem(item.id);
                      }}
                      className="tm-button tm-button-ghost tm-button-sm"
                      disabled={saving}
                    >
                      {copy.remove}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-amber-200/70">{copy.noChecklistItems}</p>
            )}
            <div className="space-y-2">
              <label className="block text-xs tm-label" htmlFor={checklistAddInputId}>
                {copy.checklistNewItems}
              </label>
              <textarea
                id={checklistAddInputId}
                value={checklistAddInput}
                onChange={(event) => setChecklistAddInput(event.target.value)}
                className="tm-input"
                rows={3}
                placeholder={copy.checklistPlaceholder}
                disabled={saving}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={addChecklistItems}
                  className="tm-button tm-button-ghost tm-button-sm"
                  disabled={saving || checklistAddInput.trim().length === 0}
                >
                  {copy.add}
                </button>
              </div>
            </div>
          </div>
        );
      case 'deadline':
        return (
          <div className="tm-editor-deadline-grid">
            <div>
              <label className="block text-sm tm-label mb-1" htmlFor={deadlineInputId}>{copy.deadline}</label>
              <input
                id={deadlineInputId}
                type="datetime-local"
                value={deadlineInput}
                onChange={(event) => setDeadlineInput(event.target.value)}
                className="tm-input"
                disabled={saving}
              />
            </div>
          </div>
        );
      case 'progress':
        return (
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm tm-label" htmlFor={progressEnabledInputId}>
              <input
                id={progressEnabledInputId}
                type="checkbox"
                checked={progressEnabled}
                onChange={(event) => setProgressEnabled(event.target.checked)}
                className="h-4 w-4 accent-amber-500"
                disabled={saving}
              />
              {copy.trackProgress}
            </label>
            {progressEnabled ? (
              <TaskProgressControls
                value={progressValue}
                onChange={setProgressValue}
                disabled={saving}
              />
            ) : (
              <p className="text-xs text-amber-200/70">{copy.progressHint}</p>
            )}
          </div>
        );
      case 'skills':
        return (
          <SkillTagsInput
            value={skillTagsInput}
            onChange={value => {
              dirtyRef.current = true;
              setSkillTagsInput(value);
            }}
            suggestions={skillOptions}
            disabled={saving}
            label={copy.skills}
            hint={copy.commaSeparated}
            placeholder={copy.skillsPlaceholder}
            inputId={skillsInputId}
          />
        );
      case 'reward':
        return (
          <div>
            <label className="block text-sm tm-label mb-1" htmlFor={completionRewardInputId}>{copy.personalReward}</label>
            <input
              id={completionRewardInputId}
              value={completionReward}
              onChange={(event) => setCompletionReward(event.target.value)}
              className="tm-input"
              placeholder={copy.personalRewardPlaceholder}
              disabled={saving}
            />
          </div>
        );
      case 'comment':
        return (
          <div>
            <label className="block text-sm tm-label mb-1" htmlFor={commentInputId}>{copy.comment}</label>
            <textarea
              id={commentInputId}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              className="tm-input"
              rows={4}
              placeholder={copy.commentPlaceholder}
              disabled={saving}
            />
          </div>
        );
      default:
        return null;
    }
  };

  return createPortal(
    <div ref={overlayRef} className={`tm-modal-overlay tm-task-editor-overlay ${portalThemeClassName} fixed inset-0 bg-black/70 flex items-start sm:items-center justify-center px-4 py-6 overflow-y-auto`}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        onChangeCapture={event => {
          if (!(event.target as HTMLElement).closest('[data-template-panel]')) dirtyRef.current = true;
        }}
        className={`w-full max-w-lg tm-panel tm-task-editor-modal ${portalThemeClassName} p-4 sm:p-5 shadow-xl max-h-[85vh] overflow-hidden flex flex-col`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="tm-editor-header">
          <h2 id={titleId} className="text-xl font-semibold tm-title">{resolvedTitle}</h2>
          {contextProject ? (
            <p className="text-xs text-amber-200/70">{copy.contextProject(contextProject.title)}</p>
          ) : null}
        </div>
        <div className="tm-editor-body overflow-y-auto pr-1 flex-1 min-h-0">
          <div className="tm-editor-core">
            <label className="block text-sm tm-label mb-1" htmlFor={titleInputId}>{copy.titleLabel}</label>
            <input
              id={titleInputId}
              value={title}
              onChange={(event) => setTitle(event.target.value.slice(0, MAX_TASK_TITLE_LENGTH))}
              className="tm-input"
              maxLength={MAX_TASK_TITLE_LENGTH}
              placeholder={copy.titlePlaceholder}
              disabled={saving}
            />
          </div>

          <TemplatePanel kind="task" title={title} disabled={saving}
            hasChanges={() => dirtyRef.current}
            read={() => {
              const fields = readFields();
              return fields && { kind: 'task', task: templateTask(fields) };
            }}
            apply={isEditMode ? undefined : entry => {
              if (entry.kind !== 'task') return;
              const next = instantiateTask(entry.task);
              setTitle(next.title);
              setBucket(next.bucket);
              setRarity(next.rarity);
              setPeriodicity(next.periodicity);
              setQuotaCount(next.quota ? String(next.quota.count) : '');
              setQuotaPer(next.quota?.per ?? 'week');
              setValue(next.xpOverride);
              setComment(next.comment ?? '');
              setCompletionReward(next.completionReward ?? '');
              setChecklistDraft(next.checklist);
              setChecklistAddInput('');
              setProgressEnabled(next.progressEnabled);
              setProgressValue(0);
              setAllowedWeekdays(next.allowedWeekdays);
              setSkillTagsInput(next.skillTags?.join(', ') ?? '');
              setActiveChip(next.checklist.length ? 'checklist' : deadlineInput ? 'deadline' : null);
              usingTemplate.current = true;
              dirtyRef.current = true;
            }}
          />

          <div className="tm-editor-core-grid">
            <div>
              <label className="block text-sm tm-label mb-1" htmlFor={bucketSelectId}>{copy.queue}</label>
              <select
                id={bucketSelectId}
                value={bucket}
                onChange={(event) => setBucket(event.target.value as TaskBucket)}
                className="tm-select"
                disabled={saving}
              >
                {TODAY_QUEUE_TABS.map((queue) => (
                  <option key={queue} value={queue}>
                    {copy.queueLabels[queue]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm tm-label mb-1" htmlFor={raritySelectId}>{copy.rarity}</label>
              <select
                id={raritySelectId}
                value={rarity}
                onChange={(event) => setRarity(event.target.value as Rarity)}
                className="tm-select"
                disabled={saving}
              >
                <option value="common">{copy.rarityLabels.common}</option>
                <option value="rare">{copy.rarityLabels.rare}</option>
                <option value="epic">{copy.rarityLabels.epic}</option>
                <option value="legendary">{copy.rarityLabels.legendary}</option>
              </select>
            </div>
            <div className="tm-editor-value-control">
              <label className="block text-sm tm-label" htmlFor={valueRangeId}>{copy.value}</label>
              <span className="text-sm text-amber-100">{value}</span>
              <input
                id={valueRangeId}
                type="range"
                min={1}
                max={10}
                step={1}
                value={value}
                onChange={(event) => {
                  valueChangedRef.current = true;
                  setValue(Number(event.target.value));
                }}
                className="tm-range"
                disabled={saving}
              />
              <div className="flex justify-between text-xs text-amber-200/70">
                <span>1</span>
                <span>10</span>
              </div>
            </div>
          </div>

          <div className="tm-editor-chip-row" aria-label={copy.extraOptionsAria}>
            {editorChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setActiveChip((current) => (current === chip.id ? null : chip.id))}
                className={`tm-editor-chip ${
                  activeChip === chip.id ? 'tm-editor-chip-active' : ''
                } ${chip.filled ? 'tm-editor-chip-filled' : ''}`}
                aria-pressed={activeChip === chip.id}
                disabled={saving}
              >
                <span>{chip.label}</span>
                <span className="tm-editor-chip-summary">{chip.summary}</span>
              </button>
            ))}
          </div>

          {activeChip ? (
            <section className="tm-panel-soft tm-editor-chip-panel p-3">
              {renderActiveChipPanel()}
            </section>
          ) : null}
        </div>

        <div className="tm-editor-footer">
          <button
            type="button"
            onClick={onClose}
            className="tm-button tm-button-ghost"
            disabled={saving}
          >
            {copy.cancel}
          </button>
          <button
            type="button"
            onClick={submit}
            className="tm-button tm-button-primary"
            disabled={saving}
          >
            {saving ? copy.saving : isEditMode ? copy.save : copy.create}
          </button>
        </div>
      </div>
    </div>,
    document.getElementById('tm-themed-portal-root') ?? document.body
  );
}
