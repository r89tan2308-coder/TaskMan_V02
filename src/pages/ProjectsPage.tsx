import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react';
import { TaskEditorModal } from '../components/TaskEditorModal';
import { TemplatePanel } from '../components/TemplatePanel';
import { useModalFocus } from '../components/useModalFocus';
import { TaskActionNotice, useTaskNotice } from '../components/TaskActionNotice';
import { showAppAlert } from '../components/AppDialog';
import { listEvents } from '../db/repositories/ledgerRepo';
import { db } from '../db';
import { Project, ProjectStatus } from '../entities/project/types';
import { Periodicity, Rarity, Task, TaskBucket } from '../entities/task/types';
import {
  getProjectActiveTasks,
  getProjectCompletedCount,
  getProjectCompletedTasks,
  getProjectProgress,
  getProjectTasks,
  isProjectCompleted
} from '../logic/projects';
import { buildTaskStatusById, TaskStatus } from '../logic/taskStatus';
import { buildTaskReorder, getTaskSortValue } from '../logic/taskReorder';
import { xpForTask } from '../logic/xp';
import { emitElegantSound } from '../features/elegant/elegantSoundEvents';
import { listProjects, updateProject } from '../services/projectsService';
import { EditConflictError } from '../services/editConflict';
import { readRestoreVersion, RestoreConflictError } from '../services/restoreVersion';
import { createProjectWithTasks, templateTask } from '../services/templatesService';
import type { TemplateTask } from '../entities/templates';
import { ProjectCompletionBonusAward } from '../services/taskEventService';
import {
  completeTask,
  listTasks,
  type TaskUndo,
  undoComplete,
  updateTaskFields
} from '../services/tasksService';
import { useLocale, type AppLocale } from '../i18n/appLocale';

const PROJECTS_COPY = {
  ru: {
    pageTitle: 'Проекты',
    studioEyebrow: 'От замысла к результату',
    totalProjects: 'Всего проектов',
    activeProjects: 'В работе',
    finishedProjects: 'Завершено',
    statusLabels: {
      active: 'Активный',
      paused: 'На паузе',
      completed: 'Завершён',
      archived: 'Архив'
    } satisfies Record<ProjectStatus, string>,
    periodicityLabels: {
      daily: 'Ежедневно',
      weekly: 'Раз в неделю',
      'one-time': 'Разово',
      monthly: 'Раз в месяц',
      yearly: 'Раз в год'
    } satisfies Record<Periodicity, string>,
    queueLabels: {
      today: 'Сегодня',
      inbox: 'Входящие',
      next: 'Далее',
      backlog: 'Запас'
    } satisfies Record<TaskBucket, string>,
    editProject: 'Редактировать проект',
    newProject: 'Новый проект',
    title: 'Название',
    titlePlaceholder: 'Например: Ремонт кухни',
    description: 'Описание',
    descriptionPlaceholder: 'Коротко: что входит в проект',
    status: 'Статус',
    cancel: 'Отмена',
    saving: 'Сохранение...',
    save: 'Сохранить',
    editProjectTask: 'Редактировать задачу проекта',
    newProjectTask: 'Новая задача проекта',
    dragHint: 'Перетащить, чтобы изменить порядок',
    moveUp: 'Выше',
    moveDown: 'Ниже',
    checklist: 'Чеклист',
    expandChecklist: 'Развернуть чеклист',
    collapseChecklist: 'Свернуть чеклист',
    overdue: 'Просрочено',
    missed: 'Пропущено',
    value: 'Ценность',
    deadline: 'Дедлайн',
    edit: 'Изменить',
    complete: 'Завершить',
    undo: 'Отменить',
    taskUpdateFailed: 'Не удалось обновить выполнение задачи.',
    projectCompleted: 'Проект завершён',
    allTasksClosed: 'Все задачи проекта закрыты.',
    completionBonus: (xp: number) => `Бонус за завершение: +${xp} XP`,
    continue: 'Продолжить',
    back: '← Проекты',
    addTask: '+ Задача',
    editProjectAction: 'Изменить проект',
    completedCount: (completed: number, total: number) => `${completed} / ${total} задач завершено`,
    activeDone: (active: number, done: number) => `Активных ${active} · Сделано ${done}`,
    progress: 'Прогресс',
    bonusAwarded: (xp: number) => `Начислен бонус: +${xp} XP`,
    activeTasks: 'Активные задачи',
    emptyActive:
      'В проекте пока нет активных задач. Добавь первую и прогресс появится автоматически.',
    completedTasks: 'Завершённые задачи',
    emptyCompleted:
      'Пока ничего не закрыто. Когда завершишь первую задачу проекта, она появится здесь.',
    intro: 'Контейнеры для больших целей. Прогресс считается по обычным задачам.',
    addProject: '+ Проект',
    loadingProjects: 'Загрузка проектов...',
    emptyTitle: 'Пока нет проектов',
    emptyText:
      'Создай проект, а потом привязывай к нему обычные задачи. Прогресс будет считаться автоматически.',
    createProject: 'Создать проект',
    open: 'Открыть',
    reorderFailed: 'Не удалось изменить порядок задач проекта.',
    updatingTask: 'Обновляем задачу...'
  },
  en: {
    pageTitle: 'Projects',
    studioEyebrow: 'From idea to outcome',
    totalProjects: 'All projects',
    activeProjects: 'In progress',
    finishedProjects: 'Completed',
    statusLabels: {
      active: 'Active',
      paused: 'Paused',
      completed: 'Completed',
      archived: 'Archive'
    } satisfies Record<ProjectStatus, string>,
    periodicityLabels: {
      daily: 'Daily',
      weekly: 'Weekly',
      'one-time': 'One-time',
      monthly: 'Monthly',
      yearly: 'Yearly'
    } satisfies Record<Periodicity, string>,
    queueLabels: {
      today: 'Today',
      inbox: 'Inbox',
      next: 'Next',
      backlog: 'Backlog'
    } satisfies Record<TaskBucket, string>,
    editProject: 'Edit Project',
    newProject: 'New Project',
    title: 'Title',
    titlePlaceholder: 'Example: Kitchen renovation',
    description: 'Description',
    descriptionPlaceholder: 'Briefly describe what belongs here',
    status: 'Status',
    cancel: 'Cancel',
    saving: 'Saving...',
    save: 'Save',
    editProjectTask: 'Edit Project Task',
    newProjectTask: 'New Project Task',
    dragHint: 'Drag to reorder',
    moveUp: 'Move up',
    moveDown: 'Move down',
    checklist: 'Checklist',
    expandChecklist: 'Expand checklist',
    collapseChecklist: 'Collapse checklist',
    overdue: 'Overdue',
    missed: 'Missed',
    value: 'Value',
    deadline: 'Due',
    edit: 'Edit',
    complete: 'Complete',
    undo: 'Undo',
    taskUpdateFailed: 'Could not update the task completion.',
    projectCompleted: 'Project Completed',
    allTasksClosed: 'All project tasks are closed.',
    completionBonus: (xp: number) => `Completion bonus: +${xp} XP`,
    continue: 'Continue',
    back: '← Projects',
    addTask: '+ Task',
    editProjectAction: 'Edit Project',
    completedCount: (completed: number, total: number) => `${completed} / ${total} tasks completed`,
    activeDone: (active: number, done: number) => `Active ${active} · Done ${done}`,
    progress: 'Progress',
    bonusAwarded: (xp: number) => `Bonus awarded: +${xp} XP`,
    activeTasks: 'Active Tasks',
    emptyActive: 'This project has no active tasks yet. Add the first one to start tracking progress.',
    completedTasks: 'Completed Tasks',
    emptyCompleted: 'Nothing is closed yet. Completed project tasks will appear here.',
    intro: 'Containers for larger goals. Progress is calculated from regular tasks.',
    addProject: '+ Project',
    loadingProjects: 'Loading projects...',
    emptyTitle: 'No Projects Yet',
    emptyText: 'Create a project, then attach regular tasks to it. Progress will update automatically.',
    createProject: 'Create Project',
    open: 'Open',
    reorderFailed: 'Could not reorder project tasks.',
    updatingTask: 'Updating task...'
  }
} satisfies Record<AppLocale, unknown>;

const pad2 = (value: number) => value.toString().padStart(2, '0');

const formatDeadline = (value?: string) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)} ${pad2(date.getHours())}:${pad2(
    date.getMinutes()
  )}`;
};

const getTaskValue = (task: Task) => xpForTask(task);

const getDisplayProjectStatus = (
  project: Project,
  tasks: Task[],
  taskStatusById: Record<string, TaskStatus>
): ProjectStatus => {
  if (project.status === 'paused' || project.status === 'archived') return project.status;
  return isProjectCompleted(tasks, taskStatusById, project.id) ? 'completed' : project.status;
};

const getProjectStatusToneClass = (status: ProjectStatus) => {
  if (status === 'completed') return 'tm-project-status-completed';
  if (status === 'paused') return 'tm-project-status-paused';
  if (status === 'archived') return 'tm-project-status-archived';
  return 'tm-project-status-active';
};

const getProjectStatusChipClass = (status: ProjectStatus) => {
  if (status === 'completed' || status === 'active') return 'tm-chip-success';
  if (status === 'paused') return 'tm-chip-warning';
  return 'tm-chip-muted';
};

function ProjectProgressBar({ value }: { value: number }) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  const normalized = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      className="tm-progress tm-progress-project w-full"
      role="progressbar"
      aria-label={copy.progress}
      aria-valuenow={normalized}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${normalized}%`}
    >
      <div className="tm-progress-fill" style={{ width: `${normalized}%` }} />
      <span className="tm-progress-value">{normalized}%</span>
    </div>
  );
}

function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  return (
    <span className={`tm-project-status tm-chip ${getProjectStatusToneClass(status)} ${getProjectStatusChipClass(status)}`}>
      {copy.statusLabels[status]}
    </span>
  );
}

function ProjectModal({
  open,
  project,
  restoreVersion,
  tasks,
  onClose,
  onSaved
}: {
  open: boolean;
  project: Project | null;
  restoreVersion: string | null;
  tasks: Task[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProjectStatus>('active');
  const [templateTasks, setTemplateTasks] = useState<TemplateTask[]>([]);
  const [saving, setSaving] = useState(false);
  const titleId = useId();
  const savingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef, open, () => {
    if (!savingRef.current) onClose();
  });

  useEffect(() => {
    if (!open) return;
    setTitle(project?.title ?? '');
    setDescription(project?.description ?? '');
    setStatus(project?.status ?? 'active');
    setTemplateTasks([]);
    setSaving(false);
  }, [open, project]);

  if (!open) return null;

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const draft = { title: trimmedTitle, description: description.trim() || undefined, status };
      if (project) {
        await updateProject(project, draft, restoreVersion);
      } else {
        await createProjectWithTasks(draft, templateTasks, restoreVersion);
      }
      await onSaved();
      emitElegantSound({ type: 'confirm' });
      onClose();
    } catch (error) {
      if (error instanceof EditConflictError || error instanceof RestoreConflictError) {
        await showAppAlert(locale === 'ru'
          ? 'В другой вкладке изменились данные проекта. Скопируйте нужные правки и откройте редактор заново.'
          : 'Project data changed in another tab. Copy your edits and reopen the editor.');
        await onSaved();
      } else {
        await showAppAlert(locale === 'ru' ? 'Не удалось сохранить проект.' : 'Could not save this project.');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="tm-project-editor-overlay fixed inset-0 bg-black/80 flex items-start sm:items-center justify-center px-4 py-6 overflow-y-auto">
      <div
        className="w-full max-w-md tm-panel p-6 shadow-xl space-y-4"
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="text-xl font-semibold tm-title">
          {project ? copy.editProject : copy.newProject}
        </h2>
        <div>
          <label className="block text-sm tm-label mb-1" htmlFor={`${titleId}-name`}>{copy.title}</label>
          <input
            id={`${titleId}-name`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="tm-input"
            placeholder={copy.titlePlaceholder}
            maxLength={120}
          />
        </div>
        <TemplatePanel kind="project" title={title} disabled={saving}
          hasChanges={() => Boolean(title.trim() || description.trim() || status !== 'active' || templateTasks.length)}
          read={() => ({
            kind: 'project', title: title.trim(), description: description.trim() || undefined,
            tasks: project ? tasks.filter(task => task.projectId === project.id && !task.archived)
              .sort((a, b) => getTaskSortValue(b) - getTaskSortValue(a)).map(templateTask) : templateTasks
          })}
          apply={project ? undefined : entry => {
            if (entry.kind !== 'project') return;
            setTitle(entry.title);
            setDescription(entry.description ?? '');
            setStatus('active');
            setTemplateTasks(entry.tasks);
          }}
        />
        {!project && templateTasks.length > 0 && (
          <div className="tm-panel-soft p-3 text-sm space-y-2">
            <p>{locale === 'ru' ? 'Будут созданы задачи' : 'Tasks to create'} ({templateTasks.length})</p>
            <ol className="list-decimal pl-5 max-h-32 overflow-auto break-words">
              {templateTasks.map((item, index) => <li key={index}>{item.title}</li>)}
            </ol>
            <button type="button" className="tm-button tm-button-ghost tm-button-sm"
              disabled={saving} onClick={() => setTemplateTasks([])}>
              {locale === 'ru' ? 'Убрать задачи из копии' : 'Remove tasks from copy'}
            </button>
          </div>
        )}
        <div>
          <label className="block text-sm tm-label mb-1" htmlFor={`${titleId}-description`}>{copy.description}</label>
          <textarea
            id={`${titleId}-description`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="tm-input"
            rows={3}
            placeholder={copy.descriptionPlaceholder}
          />
        </div>
        <div>
          <label className="block text-sm tm-label mb-1" htmlFor={`${titleId}-status`}>{copy.status}</label>
          <select
            id={`${titleId}-status`}
            value={status}
            onChange={(event) => setStatus(event.target.value as ProjectStatus)}
            className="tm-select"
          >
            <option value="active">{copy.statusLabels.active}</option>
            <option value="paused">{copy.statusLabels.paused}</option>
            <option value="completed">{copy.statusLabels.completed}</option>
            <option value="archived">{copy.statusLabels.archived}</option>
          </select>
        </div>
        <div className="flex justify-end gap-2">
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
            onClick={handleSave}
            className="tm-button tm-button-primary"
            disabled={saving}
          >
            {saving ? copy.saving : copy.save}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProjectTaskModal({
  open,
  project,
  task,
  onClose,
  onSaved
}: {
  open: boolean;
  project: Project | null;
  task: Task | null;
  onClose: () => void;
  onSaved: (undo?: TaskUndo) => Promise<void>;
}) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  return (
    <TaskEditorModal
      open={open && Boolean(project)}
      mode={task ? 'edit' : 'create'}
      task={task}
      onClose={onClose}
      onSaved={onSaved}
      projects={project ? [project] : []}
      modalTitle={task ? copy.editProjectTask : copy.newProjectTask}
      defaultBucket="next"
      contextProject={project}
    />
  );
}

function ProjectTaskRow({
  task,
  status,
  busy = false,
  onComplete,
  onUndo,
  onEdit,
  onMoveUp,
  onMoveDown,
  dragEnabled = false,
  showDragGrip = false,
  dragging = false,
  dragOver = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}: {
  task: Task;
  status: TaskStatus;
  busy?: boolean;
  onComplete: (task: Task) => void;
  onUndo: (task: Task) => void;
  onEdit: (task: Task) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  dragEnabled?: boolean;
  showDragGrip?: boolean;
  dragging?: boolean;
  dragOver?: boolean;
  onDragStart?: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragOver?: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDrop?: (event: DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragEnd?: () => void;
}) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  const deadlineLabel = formatDeadline(task.deadline);
  const taskValue = getTaskValue(task);
  const showUndo = status === 'completed';
  const checklistItems = useMemo(() => {
    if (!Array.isArray(task.checklist)) return [];
    return [...task.checklist].sort((left, right) => left.order - right.order);
  }, [task.checklist]);
  const hasChecklist = checklistItems.length > 0;
  const [checklistExpanded, setChecklistExpanded] = useState(false);
  const checklistDetailsId = useId();

  return (
    <div
      className={`tm-card tm-project-task-row px-3 py-3 space-y-3 ${
        dragging ? 'tm-dragging' : ''
      } ${dragOver ? 'tm-drag-over' : ''}`}
      onDragOver={(event) => onDragOver?.(event, task.id)}
      onDrop={(event) => onDrop?.(event, task.id)}
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={`tm-project-task-main ${dragEnabled ? 'tm-project-task-main-draggable' : ''}`}
          draggable={dragEnabled}
          onDragStart={(event) => onDragStart?.(event, task.id)}
          onDragEnd={onDragEnd}
          title={dragEnabled ? copy.dragHint : undefined}
        >
          {showDragGrip ? <span className="tm-project-task-grip" aria-hidden="true">↕</span> : null}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {hasChecklist ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setChecklistExpanded((current) => !current);
                  }}
                  className="tm-button tm-button-ghost tm-button-sm px-2"
                  aria-expanded={checklistExpanded}
                  aria-controls={checklistDetailsId}
                  aria-label={checklistExpanded ? copy.collapseChecklist : copy.expandChecklist}
                >
                  {checklistExpanded ? 'v' : '>'}
                </button>
              ) : null}
              <h3 className="tm-task-title whitespace-normal break-words">{task.title}</h3>
              {status === 'overdue' ? (
                <span className="tm-badge tm-badge-danger tm-chip tm-chip-danger">{copy.overdue}</span>
              ) : null}
              {status === 'missed' ? (
                <span className="tm-badge tm-badge-danger tm-chip tm-chip-danger">{copy.missed}</span>
              ) : null}
            </div>
            <p className="text-sm text-amber-200/80">
              {copy.queueLabels[task.bucket]} · {copy.periodicityLabels[task.periodicity]} · {copy.value} {taskValue}
            </p>
            {deadlineLabel ? <p className="text-xs text-amber-200/70">{copy.deadline} {deadlineLabel}</p> : null}
            {task.comment ? (
              <p className="text-sm text-amber-100/90 whitespace-pre-wrap">{task.comment}</p>
            ) : null}
            {hasChecklist && checklistExpanded ? (
              <div id={checklistDetailsId} className="tm-task-details tm-project-task-checklist space-y-2">
                <p className="tm-task-details-title">{copy.checklist}</p>
                <div className="space-y-2">
                  {checklistItems.map((item) => (
                    <label key={item.id} className="flex items-start gap-2 text-sm text-amber-100/90">
                      <input
                        type="checkbox"
                        checked={item.done}
                        readOnly
                        className="mt-1"
                      />
                      <span className={item.done ? 'line-through opacity-70' : ''}>
                        {item.text}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col items-stretch gap-2 shrink-0">
          {showUndo ? (
            <button
              type="button"
              onClick={() => onUndo(task)}
              disabled={busy}
              className="tm-button tm-button-steel tm-button-sm"
            >
              {copy.undo}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onComplete(task)}
              disabled={busy}
              className="tm-button tm-button-primary tm-button-sm"
              aria-label={`${copy.complete}: ${task.title}`}
            >
              ✓
            </button>
          )}
          <button
            type="button"
            onClick={() => onEdit(task)}
            disabled={busy}
            className="tm-button tm-button-ghost tm-button-sm"
          >
            {copy.edit}
          </button>
          {onMoveUp || onMoveDown ? (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={onMoveUp}
                disabled={busy || !onMoveUp}
                className="tm-button tm-button-ghost tm-button-sm min-h-10 min-w-10 flex-1"
                aria-label={`${copy.moveUp}: ${task.title}`}
                title={copy.moveUp}
              >↑</button>
              <button
                type="button"
                onClick={onMoveDown}
                disabled={busy || !onMoveDown}
                className="tm-button tm-button-ghost tm-button-sm min-h-10 min-w-10 flex-1"
                aria-label={`${copy.moveDown}: ${task.title}`}
                title={copy.moveDown}
              >↓</button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ProjectCompletionModal({
  award,
  onClose
}: {
  award: ProjectCompletionBonusAward | null;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  const titleId = useId();
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!award || typeof document === 'undefined') return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
    };
  }, [award]);

  useEffect(() => {
    if (!award || typeof document === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [award, onClose]);

  if (!award) return null;

  return (
    <div className="fixed inset-0 bg-black/80 flex items-start sm:items-center justify-center px-4 py-6 overflow-y-auto z-[190]">
      <div
        className="w-full max-w-md tm-panel p-6 shadow-xl space-y-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="space-y-2">
          <h2 id={titleId} className="text-2xl font-semibold tm-title">{copy.projectCompleted}</h2>
          <p className="text-sm text-amber-200/80">{copy.allTasksClosed}</p>
          <p className="text-base font-semibold text-emerald-300">
            {copy.completionBonus(award.bonusXp)}
          </p>
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="tm-button tm-button-primary">
            {copy.continue}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProjectsPage({ studio = false }: { studio?: boolean }) {
  const { locale } = useLocale();
  const copy = PROJECTS_COPY[locale];
  const [projects, setProjects] = useState<Project[]>([]);
  const [restoreVersion, setRestoreVersion] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskStatusById, setTaskStatusById] = useState<Record<string, TaskStatus>>({});
  const [loading, setLoading] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectEditor, setProjectEditor] = useState<{
    project: Project | null; version: string | null;
  } | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const busyTaskRef = useRef(false);
  const [projectCompletionAward, setProjectCompletionAward] = useState<ProjectCompletionBonusAward | null>(null);
  const [draggingProjectTaskId, setDraggingProjectTaskId] = useState<string | null>(null);
  const [dragOverProjectTaskId, setDragOverProjectTaskId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const [projectsData, tasksData, eventsData, version] = await db.transaction(
      'r', [db.projects, db.tasks, db.ledgerEvents, db.appMeta],
      () => Promise.all([listProjects(), listTasks(), listEvents(), readRestoreVersion()])
    );
    setRestoreVersion(version);
    setProjects(projectsData);
    setTasks(tasksData);
    setTaskStatusById(buildTaskStatusById(tasksData, eventsData));
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!selectedProjectId) return;
    if (!projects.some((project) => project.id === selectedProjectId)) {
      setSelectedProjectId(null);
    }
  }, [projects, selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const selectedProjectDisplayStatus = useMemo(
    () =>
      selectedProject ? getDisplayProjectStatus(selectedProject, tasks, taskStatusById) : null,
    [selectedProject, tasks, taskStatusById]
  );

  const selectedProjectTasks = useMemo(
    () => (selectedProject ? getProjectTasks(tasks, selectedProject.id) : []),
    [selectedProject, tasks]
  );

  const selectedProjectActiveTasks = useMemo(
    () =>
      selectedProject
        ? getProjectActiveTasks(tasks, taskStatusById, selectedProject.id)
        : [],
    [selectedProject, tasks, taskStatusById]
  );

  const selectedProjectCompletedTasks = useMemo(
    () =>
      selectedProject
        ? getProjectCompletedTasks(tasks, taskStatusById, selectedProject.id)
        : [],
    [selectedProject, tasks, taskStatusById]
  );

  const openCreateProject = () => {
    setProjectEditor({ project: null, version: restoreVersion });
  };

  const openEditProject = (project: Project) => {
    setProjectEditor({ project, version: restoreVersion });
  };

  const openCreateTask = () => {
    setEditingTask(null);
    setTaskModalOpen(true);
  };

  const openEditTask = (task: Task) => {
    setEditingTask(task);
    setTaskModalOpen(true);
  };

  const { showTaskNotice, onTaskSaved, noticeProps } = useTaskNotice(load);

  const handleComplete = async (task: Task) => {
    if (busyTaskRef.current) return;
    busyTaskRef.current = true;
    setBusyTaskId(task.id);
    try {
      const result = await completeTask(task.id);
      if (result.applied) showTaskNotice(null);
      await load();
      if (result.applied) emitElegantSound({ type: 'complete' });
      if (result.projectBonus) {
        setProjectCompletionAward(result.projectBonus);
      }
    } catch {
      await showAppAlert(copy.taskUpdateFailed);
    } finally {
      busyTaskRef.current = false;
      setBusyTaskId(null);
    }
  };

  const handleUndo = async (task: Task) => {
    if (busyTaskRef.current) return;
    busyTaskRef.current = true;
    setBusyTaskId(task.id);
    try {
      await undoComplete(task.id);
      showTaskNotice(null);
      await load();
      emitElegantSound({ type: 'undo' });
    } catch {
      await showAppAlert(copy.taskUpdateFailed);
    } finally {
      busyTaskRef.current = false;
      setBusyTaskId(null);
    }
  };

  const sortedSelectedActiveTasks = useMemo(
    () =>
      [...selectedProjectActiveTasks].sort((left, right) => {
        const sortDelta = getTaskSortValue(right) - getTaskSortValue(left);
        if (sortDelta !== 0) {
          return sortDelta;
        }
        return left.title.localeCompare(right.title, 'ru-RU');
      }),
    [selectedProjectActiveTasks]
  );

  const sortedSelectedCompletedTasks = useMemo(
    () =>
      [...selectedProjectCompletedTasks].sort((left, right) =>
        left.title.localeCompare(right.title, 'ru-RU')
      ),
    [selectedProjectCompletedTasks]
  );

  const canReorderProjectTasks = sortedSelectedActiveTasks.length > 1 && !busyTaskId;

  const reorderProjectTasks = async (sourceId: string, targetId: string) => {
    if (!canReorderProjectTasks || busyTaskRef.current) return;
    const updates = buildTaskReorder(sortedSelectedActiveTasks, sourceId, targetId);
    if (updates.length === 0) return;
    busyTaskRef.current = true;
    setDraggingProjectTaskId(null);
    setDragOverProjectTaskId(null);

    try {
      const { saved, undo } = await updateTaskFields(updates);
      const byId = new Map(saved.map(task => [task.id, task]));
      setTasks(prev => prev.map(task => byId.get(task.id) ?? task));
      showTaskNotice({ kind: 'reordered', undo });
    } catch (error) {
      await showAppAlert(copy.reorderFailed);
      await load();
    } finally {
      busyTaskRef.current = false;
    }
  };

  const handleProjectTaskDragStart = (event: DragEvent<HTMLDivElement>, taskId: string) => {
    if (!canReorderProjectTasks) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', taskId);
    setDraggingProjectTaskId(taskId);
  };

  const handleProjectTaskDragOver = (event: DragEvent<HTMLDivElement>, taskId: string) => {
    if (!canReorderProjectTasks || !draggingProjectTaskId) return;
    if (draggingProjectTaskId === taskId) return;
    if (!sortedSelectedActiveTasks.some((task) => task.id === taskId)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDragOverProjectTaskId(taskId);
  };

  const handleProjectTaskDrop = async (event: DragEvent<HTMLDivElement>, taskId: string) => {
    if (!canReorderProjectTasks) return;
    event.preventDefault();
    const sourceId = draggingProjectTaskId ?? event.dataTransfer.getData('text/plain');
    if (!sourceId || sourceId === taskId) {
      setDragOverProjectTaskId(null);
      return;
    }
    await reorderProjectTasks(sourceId, taskId);
  };

  const handleProjectTaskDragEnd = () => {
    setDraggingProjectTaskId(null);
    setDragOverProjectTaskId(null);
  };

  return (
    <div className="tm-projects-page tm-studio-native-page min-h-screen">
      <div className="tm-projects-container max-w-5xl mx-auto px-2 sm:px-4 py-8">
        <div className="tm-projects-frame tm-frame tm-reveal space-y-4 p-3 sm:p-6">
          {selectedProject ? (
            <>
              <section className="tm-projects-heading flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedProjectId(null)}
                    className="tm-button tm-button-ghost tm-button-sm"
                  >
                    {copy.back}
                  </button>
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-3xl font-semibold tm-title break-words">
                        {selectedProject.title}
                      </h1>
                      <ProjectStatusBadge status={selectedProjectDisplayStatus ?? selectedProject.status} />
                    </div>
                    {selectedProject.description ? (
                      <p className="text-sm text-amber-200/80 whitespace-pre-wrap">
                        {selectedProject.description}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={openCreateTask}
                    className="tm-button tm-button-primary"
                  >
                    {copy.addTask}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditProject(selectedProject)}
                    className="tm-button tm-button-ghost"
                  >
                    {copy.editProjectAction}
                  </button>
                </div>
              </section>

              <section className="tm-panel-soft tm-surface-inset p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-sm text-amber-200/80">
                      {copy.completedCount(
                        getProjectCompletedCount(tasks, taskStatusById, selectedProject.id),
                        selectedProjectTasks.length
                      )}
                    </p>
                    <p className="text-xs text-amber-200/70">
                      {copy.activeDone(
                        selectedProjectActiveTasks.length,
                        selectedProjectCompletedTasks.length
                      )}
                    </p>
                  </div>
                  <p className="text-lg font-semibold tm-title">
                    {getProjectProgress(tasks, taskStatusById, selectedProject.id)}%
                  </p>
                </div>
                <ProjectProgressBar
                  value={getProjectProgress(tasks, taskStatusById, selectedProject.id)}
                />
              </section>

              {selectedProjectDisplayStatus === 'completed' ? (
                <section className="tm-panel-soft tm-surface-success p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold tm-title">{copy.projectCompleted}</h2>
                    <ProjectStatusBadge status="completed" />
                  </div>
                  <p className="text-sm text-amber-200/80">{copy.allTasksClosed}</p>
                  <p className="text-xs text-amber-200/70">{copy.progress}: 100%</p>
                  {typeof selectedProject.completionBonusXp === 'number' ? (
                    <p className="text-sm font-semibold text-emerald-300">
                      {copy.bonusAwarded(selectedProject.completionBonusXp)}
                    </p>
                  ) : null}
                </section>
              ) : null}

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-xl font-semibold tm-title">{copy.activeTasks}</h2>
                  <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{selectedProjectActiveTasks.length}</span>
                </div>
                {sortedSelectedActiveTasks.length > 0 ? (
                  <div className="space-y-3">
                    {sortedSelectedActiveTasks.map((task, index) => (
                      <ProjectTaskRow
                        key={task.id}
                        task={task}
                        status={taskStatusById[task.id] ?? 'pending'}
                        busy={busyTaskId !== null}
                        onComplete={(nextTask) => {
                          void handleComplete(nextTask);
                        }}
                        onUndo={(nextTask) => {
                          void handleUndo(nextTask);
                        }}
                        onEdit={openEditTask}
                        onMoveUp={index > 0
                          ? () => void reorderProjectTasks(task.id, sortedSelectedActiveTasks[index - 1].id)
                          : undefined}
                        onMoveDown={index < sortedSelectedActiveTasks.length - 1
                          ? () => void reorderProjectTasks(task.id, sortedSelectedActiveTasks[index + 1].id)
                          : undefined}
                        dragEnabled={canReorderProjectTasks}
                        showDragGrip={canReorderProjectTasks}
                        dragging={draggingProjectTaskId === task.id}
                        dragOver={dragOverProjectTaskId === task.id && draggingProjectTaskId !== task.id}
                        onDragStart={handleProjectTaskDragStart}
                        onDragOver={handleProjectTaskDragOver}
                        onDrop={(event, taskId) => {
                          void handleProjectTaskDrop(event, taskId);
                        }}
                        onDragEnd={handleProjectTaskDragEnd}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="tm-panel-soft tm-surface-muted p-4">
                    <p className="text-sm text-amber-200/80">
                      {copy.emptyActive}
                    </p>
                  </div>
                )}
              </section>

              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-xl font-semibold tm-title">{copy.completedTasks}</h2>
                  <span className="tm-badge tm-badge-note tm-chip tm-chip-muted">{selectedProjectCompletedTasks.length}</span>
                </div>
                {sortedSelectedCompletedTasks.length > 0 ? (
                  <div className="space-y-3">
                    {sortedSelectedCompletedTasks.map((task) => (
                      <ProjectTaskRow
                        key={task.id}
                        task={task}
                        status={taskStatusById[task.id] ?? 'completed'}
                        busy={busyTaskId !== null}
                        onComplete={(nextTask) => {
                          void handleComplete(nextTask);
                        }}
                        onUndo={(nextTask) => {
                          void handleUndo(nextTask);
                        }}
                        onEdit={openEditTask}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="tm-panel-soft tm-surface-muted p-4">
                    <p className="text-sm text-amber-200/80">
                      {copy.emptyCompleted}
                    </p>
                  </div>
                )}
              </section>
            </>
          ) : (
            <>
              <section className="tm-projects-heading flex flex-wrap items-center justify-between gap-3">
                <div>
                  {studio && <p className="tm-studio-eyebrow">{copy.studioEyebrow}</p>}
                  <h1 className={studio ? 'tm-title tm-studio-page-title' : 'sr-only'}>{copy.pageTitle}</h1>
                  <p className="text-sm text-amber-200/80">
                    {copy.intro}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateProject}
                  className="tm-button tm-button-primary"
                >
                  {copy.addProject}
                </button>
              </section>

              {studio && !loading && (
                <dl className="tm-studio-project-summary">
                  <div><dt>{copy.totalProjects}</dt><dd>{projects.length}</dd></div>
                  <div><dt>{copy.activeProjects}</dt><dd>{projects.filter((project) => getDisplayProjectStatus(project, tasks, taskStatusById) === 'active').length}</dd></div>
                  <div><dt>{copy.finishedProjects}</dt><dd>{projects.filter((project) => getDisplayProjectStatus(project, tasks, taskStatusById) === 'completed').length}</dd></div>
                </dl>
              )}

              {loading ? (
                <div className="tm-panel-soft p-4">
                  <p className="text-amber-200/80">{copy.loadingProjects}</p>
                </div>
              ) : projects.length === 0 ? (
                <div className="tm-projects-empty tm-panel-soft tm-surface-muted p-5 space-y-3">
                  <h2 className="text-xl font-semibold tm-title">{copy.emptyTitle}</h2>
                  <p className="text-sm text-amber-200/80">
                    {copy.emptyText}
                  </p>
                  <div>
                    <button
                      type="button"
                      onClick={openCreateProject}
                      className="tm-button tm-button-primary"
                    >
                      {copy.createProject}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="tm-projects-grid space-y-3">
                  {projects.map((project) => {
                    const totalTasks = getProjectTasks(tasks, project.id).length;
                    const completedCount = getProjectCompletedCount(tasks, taskStatusById, project.id);
                    const progress = getProjectProgress(tasks, taskStatusById, project.id);
                    const displayStatus = getDisplayProjectStatus(project, tasks, taskStatusById);
                    return (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => setSelectedProjectId(project.id)}
                        className="tm-panel-soft tm-surface-interactive tm-project-card p-4 text-left w-full"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-2 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-xl font-semibold tm-title break-words">
                                {project.title}
                              </h2>
                              <ProjectStatusBadge status={displayStatus} />
                            </div>
                            {project.description ? (
                              <p className="text-sm text-amber-200/80 whitespace-pre-wrap">
                                {project.description}
                              </p>
                            ) : null}
                            <p className="text-sm text-amber-200/80">
                              {copy.completedCount(completedCount, totalTasks)}
                            </p>
                            <ProjectProgressBar value={progress} />
                          </div>
                          <span className="tm-button tm-button-ghost tm-button-sm">{copy.open}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {noticeProps && <TaskActionNotice {...noticeProps} />}

      <ProjectModal
        open={Boolean(projectEditor)}
        project={projectEditor?.project ?? null}
        restoreVersion={projectEditor?.version ?? null}
        tasks={selectedProjectTasks}
        onClose={() => setProjectEditor(null)}
        onSaved={load}
      />

      <ProjectTaskModal
        open={taskModalOpen}
        project={selectedProject}
        task={editingTask}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        onSaved={onTaskSaved}
      />

      <ProjectCompletionModal
        award={projectCompletionAward}
        onClose={() => setProjectCompletionAward(null)}
      />

      {busyTaskId ? (
        <div className="tm-project-busy-toast" role="status" aria-live="polite">
          {copy.updatingTask}
        </div>
      ) : null}
    </div>
  );
}
