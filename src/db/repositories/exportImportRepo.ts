import { db } from '../index';
import type {
  AllowedWeekday,
  Periodicity,
  Rarity,
  Task,
  TaskBucket
} from '../../entities/task/types';
import type { Project, ProjectStatus } from '../../entities/project/types';
import type { Reward } from '../../entities/reward/types';
import type { DailyLogEntry } from '../../entities/dailyLog/types';
import type { LedgerEvent, LedgerEventKind } from '../../entities/ledger/types';
import type { ExportMetadata, ImportPayload } from '../../entities/app/types';
import { suggestTaskBucket } from '../../entities/task/buckets';
import {
  isUnsafeAppMetaKey,
  validateKnownAppMetaValue
} from './backupAppMetaValidation';
import { scheduleAppBadgeRefresh } from '../../services/appBadgeService';
import { REMINDER_CLAIM_KEY, RESTORE_VERSION, TASK_UNDO_GENERATION } from './appMetaRepo';

const localKeys = new Set([TASK_UNDO_GENERATION, RESTORE_VERSION, REMINDER_CLAIM_KEY]);

export interface ExportBundle {
  meta: ExportMetadata;
  tasks: Task[];
  projects: Project[];
  rewards: Reward[];
  dailyLogs: DailyLogEntry[];
  ledgerEvents: LedgerEvent[];
  appMeta: Record<string, unknown>;
}

type ExportBundleData = Omit<ExportBundle, 'meta'>;
type SupportedImportPayload = ExportBundle | ImportPayload<ExportBundleData>;

export interface ValidatedBackupImport {
  meta: ExportMetadata;
  data: ExportBundleData;
  repairedQuotaCount: number;
  recoveredProjectCount?: number;
}

const SUPPORTED_BACKUP_SCHEMA_VERSION = 1;

const TASK_BUCKETS = new Set<TaskBucket>(['inbox', 'today', 'next', 'backlog']);
const RARITIES = new Set<Rarity>(['common', 'rare', 'epic', 'legendary']);
const PERIODICITIES = new Set<Periodicity>([
  'daily',
  'weekly',
  'one-time',
  'monthly',
  'yearly'
]);
const ALLOWED_WEEKDAYS = new Set<AllowedWeekday>([1, 2, 3, 4, 5, 6, 7]);
const PROJECT_STATUSES = new Set<ProjectStatus>(['active', 'paused', 'completed', 'archived']);
const LEDGER_EVENT_KINDS = new Set<LedgerEventKind>(['task', 'reward', 'adjustment']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fail = (message: string): never => {
  throw new Error(`Invalid backup import: ${message}`);
};

const requireRecord = (value: unknown, path: string): Record<string, unknown> => {
  if (isRecord(value)) {
    return value;
  }
  return fail(`${path} must be an object.`);
};

const requireArray = (value: unknown, path: string): unknown[] => {
  if (Array.isArray(value)) {
    return value;
  }
  return fail(`${path} must be an array.`);
};

const requireOptionalArray = (value: unknown, path: string): unknown[] => {
  if (value === undefined) return [];
  return requireArray(value, path);
};

const requireString = (value: unknown, path: string): string => {
  if (typeof value === 'string') {
    return value;
  }
  return fail(`${path} must be a string.`);
};

const requireNonEmptyString = (value: unknown, path: string): string => {
  const text = requireString(value, path);
  if (!text.trim()) {
    fail(`${path} must be a non-empty string.`);
  }
  return text;
};

const requireOptionalString = (value: unknown, path: string): string | undefined => {
  if (value === undefined) return undefined;
  return requireString(value, path);
};

const requireOptionalNonEmptyString = (value: unknown, path: string): string | undefined => {
  if (value === undefined) return undefined;
  return requireNonEmptyString(value, path);
};

const requireBoolean = (value: unknown, path: string): boolean => {
  if (typeof value === 'boolean') {
    return value;
  }
  return fail(`${path} must be a boolean.`);
};

const requireFiniteNumber = (value: unknown, path: string): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fail(`${path} must be a finite number.`);
};

const requireOptionalFiniteNumber = (value: unknown, path: string): number | undefined => {
  if (value === undefined) return undefined;
  return requireFiniteNumber(value, path);
};

const requireSafeInteger = (
  value: unknown,
  path: string,
  minimum = Number.MIN_SAFE_INTEGER,
  maximum = Number.MAX_SAFE_INTEGER
): number => {
  const parsed = requireFiniteNumber(value, path);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    fail(`${path} must be a safe integer between ${minimum} and ${maximum}.`);
  }
  return parsed;
};

const requireOptionalSafeInteger = (
  value: unknown,
  path: string,
  minimum = Number.MIN_SAFE_INTEGER,
  maximum = Number.MAX_SAFE_INTEGER
): number | undefined => {
  if (value === undefined) return undefined;
  return requireSafeInteger(value, path, minimum, maximum);
};

const isValidDateString = (value: string) => Number.isFinite(Date.parse(value));

const requireDateString = (value: unknown, path: string): string => {
  const text = requireNonEmptyString(value, path);
  if (!isValidDateString(text)) {
    fail(`${path} must be a valid date string.`);
  }
  return text;
};

const requireOptionalDateString = (value: unknown, path: string): string | undefined => {
  if (value === undefined) return undefined;
  return requireDateString(value, path);
};

const requireDateOnlyString = (value: unknown, path: string): string => {
  const text = requireNonEmptyString(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    fail(`${path} must use YYYY-MM-DD format.`);
  }
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    fail(`${path} must be a valid calendar date.`);
  }
  return text;
};

const requireEnum = <T extends string>(
  value: unknown,
  allowed: Set<T>,
  path: string
): T => {
  if (typeof value !== 'string' || !allowed.has(value as T)) {
    fail(`${path} contains an unsupported value.`);
  }
  return value as T;
};

const rejectDuplicateIds = <T extends { id: string }>(items: T[], path: string) => {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) {
      fail(`${path} contains duplicate id "${item.id}".`);
    }
    ids.add(item.id);
  }
};

const validateMetadata = (value: unknown): ExportMetadata => {
  const meta = requireRecord(value, 'meta');
  if (meta.schemaVersion !== SUPPORTED_BACKUP_SCHEMA_VERSION) {
    fail(`meta.schemaVersion must be ${SUPPORTED_BACKUP_SCHEMA_VERSION}.`);
  }
  requireDateString(meta.exportedAt, 'meta.exportedAt');
  requireOptionalString(meta.appVersion, 'meta.appVersion');
  if (meta.source !== undefined && meta.source !== 'taskman-pwa') {
    fail('meta.source contains an unsupported value.');
  }
  return meta as unknown as ExportMetadata;
};

const looksLikePlanImportPayload = (value: Record<string, unknown>) => {
  if (Array.isArray(value.createProjects) || Array.isArray(value.createTasks)) {
    return true;
  }
  return (
    Array.isArray(value.projects) &&
    Array.isArray(value.tasks) &&
    !Array.isArray(value.rewards) &&
    !Array.isArray(value.ledgerEvents)
  );
};

const validateBackupMetadata = (
  root: Record<string, unknown>,
  _dataRoot: Record<string, unknown>
): ExportMetadata => {
  if (root.meta !== undefined) {
    return validateMetadata(root.meta);
  }

  if (looksLikePlanImportPayload(root)) {
    fail('this looks like a plan export. Use "Загрузить план" instead of backup restore.');
  }

  return fail('meta must be an object.');
};

const validateChecklist = (value: unknown, path: string) => {
  const checklist = requireArray(value, path);
  const ids = new Set<string>();
  for (const [index, itemValue] of checklist.entries()) {
    const item = requireRecord(itemValue, `${path}[${index}]`);
    const id = requireNonEmptyString(item.id, `${path}[${index}].id`);
    if (ids.has(id)) fail(`${path}[${index}].id is a duplicate checklist item id.`);
    ids.add(id);
    requireString(item.text, `${path}[${index}].text`);
    requireBoolean(item.done, `${path}[${index}].done`);
    requireSafeInteger(item.order, `${path}[${index}].order`, 0);
  }
};

const validateTask = (value: unknown, index: number): Task => {
  const path = `tasks[${index}]`;
  const task = requireRecord(value, path);
  requireNonEmptyString(task.id, `${path}.id`);
  requireNonEmptyString(task.title, `${path}.title`);
  const rarity = requireEnum(task.rarity, RARITIES, `${path}.rarity`);
  const periodicity = requireEnum(task.periodicity, PERIODICITIES, `${path}.periodicity`);
  const createdAt = requireDateString(task.createdAt, `${path}.createdAt`);
  const updatedAt = requireDateString(task.updatedAt, `${path}.updatedAt`);
  const bucket =
    task.bucket === undefined
      ? suggestTaskBucket({
          deadline: typeof task.deadline === 'string' ? task.deadline : undefined,
          periodicity,
          createdAt,
          updatedAt,
          rarity
        })
      : requireEnum(task.bucket, TASK_BUCKETS, `${path}.bucket`);
  requireOptionalString(task.comment, `${path}.comment`);
  requireOptionalString(task.completionReward, `${path}.completionReward`);

  if (task.projectId !== undefined && task.projectId !== null) {
    requireNonEmptyString(task.projectId, `${path}.projectId`);
  }
  if (task.checklist !== undefined) {
    validateChecklist(task.checklist, `${path}.checklist`);
  }
  if (task.skillTags !== undefined) {
    for (const [tagIndex, tag] of requireArray(task.skillTags, `${path}.skillTags`).entries()) {
      requireString(tag, `${path}.skillTags[${tagIndex}]`);
    }
  }
  if (task.quota !== undefined) {
    const quota = requireRecord(task.quota, `${path}.quota`);
    requireSafeInteger(quota.count, `${path}.quota.count`, 0);
    requireEnum(quota.per, new Set(['week', 'month']), `${path}.quota.per`);
  }
  if (task.allowedWeekdays !== undefined) {
    for (const [dayIndex, day] of requireArray(
      task.allowedWeekdays,
      `${path}.allowedWeekdays`
    ).entries()) {
      if (typeof day !== 'number' || !ALLOWED_WEEKDAYS.has(day as AllowedWeekday)) {
        fail(`${path}.allowedWeekdays[${dayIndex}] contains an unsupported value.`);
      }
    }
  }
  requireOptionalDateString(task.deadline, `${path}.deadline`);
  if (task.reminder !== undefined) {
    if (task.deadline === undefined) {
      fail(`${path}.reminder requires ${path}.deadline.`);
    }
    const reminder = requireRecord(task.reminder, `${path}.reminder`);
    requireSafeInteger(reminder.offsetMinutes, `${path}.reminder.offsetMinutes`, 0);
  }
  requireOptionalSafeInteger(task.xpOverride, `${path}.xpOverride`, 1);
  if (task.progressEnabled !== undefined) {
    requireBoolean(task.progressEnabled, `${path}.progressEnabled`);
  }
  if (task.progressValue !== undefined) {
    requireSafeInteger(task.progressValue, `${path}.progressValue`, 0, 100);
  }
  requireOptionalFiniteNumber(task.sortOrder, `${path}.sortOrder`);
  if (task.archived !== undefined) {
    requireBoolean(task.archived, `${path}.archived`);
  }
  return {
    ...task,
    bucket,
    rarity,
    periodicity,
    createdAt,
    updatedAt
  } as unknown as Task;
};

const validateProject = (value: unknown, index: number): Project => {
  const path = `projects[${index}]`;
  const project = requireRecord(value, path);
  requireNonEmptyString(project.id, `${path}.id`);
  requireNonEmptyString(project.title, `${path}.title`);
  requireOptionalString(project.description, `${path}.description`);
  requireEnum(project.status, PROJECT_STATUSES, `${path}.status`);
  requireDateString(project.createdAt, `${path}.createdAt`);
  requireOptionalDateString(project.completedAt, `${path}.completedAt`);
  requireOptionalSafeInteger(project.completionBonusXp, `${path}.completionBonusXp`, 1);
  requireOptionalDateString(project.completionBonusAwardedAt, `${path}.completionBonusAwardedAt`);
  requireOptionalNonEmptyString(project.completionBonusEventId, `${path}.completionBonusEventId`);
  return project as unknown as Project;
};

const validateReward = (value: unknown, index: number): Reward => {
  const path = `rewards[${index}]`;
  const reward = requireRecord(value, path);
  requireNonEmptyString(reward.id, `${path}.id`);
  requireNonEmptyString(reward.name, `${path}.name`);
  requireSafeInteger(reward.cost, `${path}.cost`, 1);
  requireBoolean(reward.repeatable, `${path}.repeatable`);
  requireOptionalSafeInteger(reward.cooldownHours, `${path}.cooldownHours`, 1);
  requireDateString(reward.createdAt, `${path}.createdAt`);
  requireDateString(reward.updatedAt, `${path}.updatedAt`);
  return reward as unknown as Reward;
};

const validateDailyLogEntry = (value: unknown, index: number): DailyLogEntry => {
  const path = `dailyLogs[${index}]`;
  const entry = requireRecord(value, path);
  requireNonEmptyString(entry.id, `${path}.id`);
  requireNonEmptyString(entry.taskId, `${path}.taskId`);
  requireDateOnlyString(entry.date, `${path}.date`);
  requireDateString(entry.loggedAt, `${path}.loggedAt`);
  const deltaXp = requireSafeInteger(entry.deltaXp, `${path}.deltaXp`);
  requireOptionalString(entry.note, `${path}.note`);
  return {
    ...entry,
    deltaXp
  } as unknown as DailyLogEntry;
};

const validateLedgerEvent = (value: unknown, index: number): LedgerEvent => {
  const path = `ledgerEvents[${index}]`;
  const event = requireRecord(value, path);
  requireNonEmptyString(event.id, `${path}.id`);
  requireEnum(event.kind, LEDGER_EVENT_KINDS, `${path}.kind`);
  if (event.taskId !== undefined) {
    requireNonEmptyString(event.taskId, `${path}.taskId`);
  }
  if (event.rewardId !== undefined) {
    requireNonEmptyString(event.rewardId, `${path}.rewardId`);
  }
  requireSafeInteger(event.deltaXp, `${path}.deltaXp`);
  requireDateString(event.createdAt, `${path}.createdAt`);
  requireOptionalString(event.note, `${path}.note`);
  if (event.meta !== undefined) {
    requireRecord(event.meta, `${path}.meta`);
  }
  return event as unknown as LedgerEvent;
};

const validateAppMeta = (value: unknown): Record<string, unknown> => {
  const appMeta = requireRecord(value, 'appMeta');
  for (const [key, entry] of Object.entries(appMeta)) {
    if (isUnsafeAppMetaKey(key)) {
      fail(`appMeta contains unsafe key "${key}".`);
    }
    validateKnownAppMetaValue(key, entry, fail);
  }
  return Object.fromEntries(Object.entries(appMeta).filter(([key]) => !localKeys.has(key)));
};

const validateCrossTableReferences = (data: ExportBundleData, recoverProjects: boolean) => {
  const projectIds = new Set(data.projects.map((project) => project.id));
  let count = 0;
  for (const task of data.tasks) {
    if (task.projectId && !projectIds.has(task.projectId)) {
      if (!recoverProjects) fail('tasks contains a projectId that is not present in projects.');
      // Preserve each original link in a separate, identifiable placeholder group.
      // Only the in-memory backup is repaired, never the source database or file.
      const title = data.appMeta.appLocale === 'en' ? 'Recovered project' : 'Восстановленный проект';
      projectIds.add(task.projectId);
      data.projects.push({
        id: task.projectId, title: `${title} ${++count}`, status: 'paused', createdAt: task.createdAt
      });
    }
  }
  return count;
};

export const validateBackupImportPayload = (
  payload: unknown, options: { recoverProjects?: boolean } = {}
): ValidatedBackupImport => {
  const root = requireRecord(payload, 'payload');
  // Keep legacy { meta, data } support because the existing app-level import type already
  // accepted ImportPayload<ExportBundleData>. Do not broaden beyond this wrapper shape.
  const hasDataWrapper = Object.hasOwn(root, 'data');
  const dataRoot = hasDataWrapper ? requireRecord(root.data, 'data') : root;
  const meta = validateBackupMetadata(root, dataRoot);

  let repairedQuotaCount = 0;
  const tasks = requireArray(dataRoot.tasks, 'tasks').map((value, index) => {
    const task = validateTask(value, index);
    if (task.quota?.count !== 0) return task;
    // Older editors truncated fractional input to zero. Today displayed it as one.
    repairedQuotaCount++;
    return { ...task, quota: { ...task.quota, count: 1 } };
  });
  const data: ExportBundleData = {
    tasks,
    projects: requireOptionalArray(dataRoot.projects, 'projects').map(validateProject),
    rewards: requireArray(dataRoot.rewards, 'rewards').map(validateReward),
    dailyLogs: requireArray(dataRoot.dailyLogs, 'dailyLogs').map(validateDailyLogEntry),
    ledgerEvents: requireArray(dataRoot.ledgerEvents, 'ledgerEvents').map(validateLedgerEvent),
    appMeta: validateAppMeta(dataRoot.appMeta)
  };

  rejectDuplicateIds(data.tasks, 'tasks');
  rejectDuplicateIds(data.projects, 'projects');
  rejectDuplicateIds(data.rewards, 'rewards');
  rejectDuplicateIds(data.dailyLogs, 'dailyLogs');
  rejectDuplicateIds(data.ledgerEvents, 'ledgerEvents');
  const recoveredProjectCount = validateCrossTableReferences(data, options.recoverProjects === true);
  return { meta, data, repairedQuotaCount, ...(recoveredProjectCount ? { recoveredProjectCount } : {}) };
};

export async function readAllForExport(
  meta: ExportMetadata, onRecovery?: (projectCount: number, replacedIds: number) => void
): Promise<ExportBundle> {
  const [tasks, projects, rewards, dailyLogs, ledgerEvents, appMeta] = await db.transaction(
    'r',
    [db.tasks, db.projects, db.rewards, db.dailyLogs, db.ledgerEvents, db.appMeta],
    () => Promise.all([
    db.tasks.toArray(),
    db.projects.toArray(),
    db.rewards.toArray(),
    db.dailyLogs.toArray(),
    db.ledgerEvents.toArray(),
    db.appMeta.toArray()
    ])
  );

  const metaMap: Record<string, unknown> = Object.create(null);
  for (const entry of appMeta) {
    if (localKeys.has(entry.key)) continue;
    metaMap[entry.key] = entry.value;
  }

  // Older versions accepted repeated ids. Preserve both texts in the rollback
  // snapshot without changing the database or relaxing validation of incoming files.
  let replacedIds = 0;
  function distinctIds(items: unknown[]) {
    const reserved = new Set(items.map(item => isRecord(item) ? item.id : undefined));
    const seen = new Set<string>();
    let suffix = 0;
    return items.map(item => {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) return item;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        return item;
      }
      let id: string;
      do { id = `recovered-${++suffix}`; } while (reserved.has(id));
      replacedIds++;
      return { ...item, id };
    });
  }
  const notes = metaMap.notes;
  if (Array.isArray(notes)) metaMap.notes = distinctIds(notes);
  if (isRecord(notes) && Array.isArray(notes.notes)) {
    metaMap.notes = { ...notes, notes: distinctIds(notes.notes) };
  }
  const portableTasks = tasks.map(task => Array.isArray(task.checklist)
    ? { ...task, checklist: distinctIds(task.checklist) } : task);

  // Both downloads and local snapshots must pass the same checks as a restore.
  const checked = validateBackupImportPayload({
    meta, tasks: portableTasks, projects, rewards, dailyLogs, ledgerEvents, appMeta: metaMap
  }, { recoverProjects: true });
  if (checked.recoveredProjectCount || replacedIds) {
    onRecovery?.(checked.recoveredProjectCount ?? 0, replacedIds);
  }
  return { meta, ...checked.data };
}

export async function replaceAllFromValidatedImport(
  validatedImport: ValidatedBackupImport
): Promise<void> {
  const { tasks, projects, rewards, dailyLogs, ledgerEvents, appMeta } = validatedImport.data;

  await db.transaction(
    'rw',
    [db.tasks, db.projects, db.rewards, db.dailyLogs, db.ledgerEvents, db.appMeta],
    async () => {
      await Promise.all([
        db.tasks.clear(),
        db.projects.clear(),
        db.rewards.clear(),
        db.dailyLogs.clear(),
        db.ledgerEvents.clear(),
        db.appMeta.clear()
      ]);

      if (tasks?.length) await db.tasks.bulkAdd(tasks);
      if (projects?.length) await db.projects.bulkAdd(projects);
      if (rewards?.length) await db.rewards.bulkAdd(rewards);
      if (dailyLogs?.length) await db.dailyLogs.bulkAdd(dailyLogs);
      if (ledgerEvents?.length) await db.ledgerEvents.bulkAdd(ledgerEvents);

      // Even restoring the same backup twice must invalidate editors in other tabs.
      const updatedAt = new Date().toISOString();
      const version = globalThis.crypto?.randomUUID?.() ?? `${updatedAt}-${Math.random().toString(36).slice(2)}`;
      const entries = Object.entries(appMeta)
        .filter(([key]) => !localKeys.has(key))
        .map(([key, value]) => ({ key, value, updatedAt }));
      await db.appMeta.bulkAdd([...entries, { key: RESTORE_VERSION, value: version, updatedAt }]);
    }
  );
  scheduleAppBadgeRefresh();
}

export async function replaceAllFromImport(payload: SupportedImportPayload): Promise<void> {
  const validatedImport = validateBackupImportPayload(payload);
  await replaceAllFromValidatedImport(validatedImport);
}
