import { TEMPLATES_KEY, validTemplates } from '../../entities/templates';

type ValidationFailure = (message: string) => never;

const PROTOTYPE_SENSITIVE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const BASE64_IMAGE_DATA_URL =
  /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requireRecord = (
  value: unknown,
  path: string,
  fail: ValidationFailure
): Record<string, unknown> => {
  if (isRecord(value)) return value;
  fail(`${path} must be an object.`);
};

const requireArray = (value: unknown, path: string, fail: ValidationFailure): unknown[] => {
  if (Array.isArray(value)) return value;
  fail(`${path} must be an array.`);
};

const requireString = (value: unknown, path: string, fail: ValidationFailure): string => {
  if (typeof value === 'string') return value;
  fail(`${path} must be a string.`);
};

const requireNonEmptyString = (
  value: unknown,
  path: string,
  fail: ValidationFailure
): string => {
  const text = requireString(value, path, fail);
  if (text.trim()) return text;
  fail(`${path} must be a non-empty string.`);
};

const requireSafeInteger = (
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
  fail: ValidationFailure
): number => {
  if (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  ) {
    return value;
  }
  fail(`${path} must be a safe integer between ${minimum} and ${maximum}.`);
};

const requireValidDateString = (value: unknown, path: string, fail: ValidationFailure): string => {
  const text = requireNonEmptyString(value, path, fail);
  if (Number.isFinite(Date.parse(text))) return text;
  fail(`${path} must be a valid date string.`);
};

const requireEnum = (
  value: unknown,
  allowed: readonly string[],
  path: string,
  fail: ValidationFailure
): string => {
  if (typeof value === 'string' && allowed.includes(value)) return value;
  fail(`${path} contains an unsupported value.`);
};

const validateMapKey = (key: string, path: string, fail: ValidationFailure): void => {
  if (!key.trim() || PROTOTYPE_SENSITIVE_KEYS.has(key)) {
    fail(`${path} contains an unsafe key.`);
  }
};

const validateStringArray = (value: unknown, path: string, fail: ValidationFailure): void => {
  for (const [index, item] of requireArray(value, path, fail).entries()) {
    requireNonEmptyString(item, `${path}[${index}]`, fail);
  }
};

const validateStringMap = (value: unknown, path: string, fail: ValidationFailure): void => {
  const map = requireRecord(value, path, fail);
  for (const [key, entry] of Object.entries(map)) {
    validateMapKey(key, path, fail);
    requireString(entry, `${path}.${key}`, fail);
  }
};

const validateNumberMap = (
  value: unknown,
  path: string,
  maximum: number,
  fail: ValidationFailure
): void => {
  const map = requireRecord(value, path, fail);
  for (const [key, entry] of Object.entries(map)) {
    validateMapKey(key, path, fail);
    requireSafeInteger(entry, `${path}.${key}`, 0, maximum, fail);
  }
};

const validateWheelSegments = (value: unknown, path: string, fail: ValidationFailure): void => {
  for (const [index, rawSegment] of requireArray(value, path, fail).entries()) {
    const segmentPath = `${path}[${index}]`;
    const segment = requireRecord(rawSegment, segmentPath, fail);
    requireNonEmptyString(segment.id, `${segmentPath}.id`, fail);
    requireString(segment.name, `${segmentPath}.name`, fail);
    requireSafeInteger(segment.score, `${segmentPath}.score`, 0, 10, fail);
  }
};

const validateStatItems = (
  value: unknown,
  path: string,
  maximum: number,
  fail: ValidationFailure
): void => {
  for (const [index, rawItem] of requireArray(value, path, fail).entries()) {
    const itemPath = `${path}[${index}]`;
    const item = requireRecord(rawItem, itemPath, fail);
    requireNonEmptyString(item.id, `${itemPath}.id`, fail);
    requireString(item.name, `${itemPath}.name`, fail);
    requireSafeInteger(item.value, `${itemPath}.value`, 0, maximum, fail);
  }
};

const validateNotes = (value: unknown, path: string, fail: ValidationFailure): void => {
  const notes = Array.isArray(value)
    ? value
    : requireArray(requireRecord(value, path, fail).notes, `${path}.notes`, fail);
  const ids = new Set<string>();
  for (const [index, rawNote] of notes.entries()) {
    const notePath = `${path}.notes[${index}]`;
    const note = requireRecord(rawNote, notePath, fail);
    const id = requireNonEmptyString(note.id, `${notePath}.id`, fail);
    if (ids.has(id)) fail(`${notePath}.id is a duplicate note id.`);
    ids.add(id);
    requireString(note.title, `${notePath}.title`, fail);
    requireString(note.summary, `${notePath}.summary`, fail);
    requireString(note.body, `${notePath}.body`, fail);
    requireEnum(note.rarity, ['common', 'rare', 'epic', 'legendary'], `${notePath}.rarity`, fail);
    requireValidDateString(note.createdAt, `${notePath}.createdAt`, fail);
    requireValidDateString(note.updatedAt, `${notePath}.updatedAt`, fail);
    if (note.sortOrder !== undefined && typeof note.sortOrder !== 'number') {
      fail(`${notePath}.sortOrder must be a number.`);
    }
    if (typeof note.sortOrder === 'number' && !Number.isFinite(note.sortOrder)) {
      fail(`${notePath}.sortOrder must be finite.`);
    }
  }
};

const validateReminderSettings = (value: unknown, path: string, fail: ValidationFailure): void => {
  const settings = requireRecord(value, path, fail);
  for (const key of [
    'eveningReviewEnabled',
    'morningCheckInEnabled',
    'overdueReminderEnabled'
  ]) {
    if (settings[key] !== undefined && typeof settings[key] !== 'boolean') {
      fail(`${path}.${key} must be a boolean.`);
    }
  }
  for (const key of ['eveningReviewTime', 'morningCheckInTime']) {
    const time = settings[key];
    if (time !== undefined && (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
      fail(`${path}.${key} must use HH:mm format.`);
    }
  }
  if (settings.lastNotificationShownAt !== undefined) {
    const lastShown = requireRecord(
      settings.lastNotificationShownAt,
      `${path}.lastNotificationShownAt`,
      fail
    );
    for (const [key, shownAt] of Object.entries(lastShown)) {
      validateMapKey(key, `${path}.lastNotificationShownAt`, fail);
      requireValidDateString(shownAt, `${path}.lastNotificationShownAt.${key}`, fail);
    }
  }
};

const validateTetrisRecords = (value: unknown, path: string, fail: ValidationFailure): void => {
  for (const [index, rawRecord] of requireArray(value, path, fail).entries()) {
    const recordPath = `${path}[${index}]`;
    const record = requireRecord(rawRecord, recordPath, fail);
    requireNonEmptyString(record.id, `${recordPath}.id`, fail);
    requireSafeInteger(record.score, `${recordPath}.score`, 0, Number.MAX_SAFE_INTEGER, fail);
    requireSafeInteger(record.lines, `${recordPath}.lines`, 0, Number.MAX_SAFE_INTEGER, fail);
    requireSafeInteger(record.level, `${recordPath}.level`, 0, Number.MAX_SAFE_INTEGER, fail);
    requireSafeInteger(record.durationMs, `${recordPath}.durationMs`, 0, Number.MAX_SAFE_INTEGER, fail);
    requireValidDateString(record.achievedAt, `${recordPath}.achievedAt`, fail);
  }
};

const validateSkillsSnapshots = (value: unknown, path: string, fail: ValidationFailure): void => {
  const history = requireRecord(value, path, fail);
  for (const [index, rawSnapshot] of requireArray(history.snapshots, `${path}.snapshots`, fail).entries()) {
    const snapshotPath = `${path}.snapshots[${index}]`;
    const snapshot = requireRecord(rawSnapshot, snapshotPath, fail);
    requireNonEmptyString(snapshot.id, `${snapshotPath}.id`, fail);
    requireValidDateString(snapshot.createdAt, `${snapshotPath}.createdAt`, fail);
    validateWheelSegments(snapshot.segments, `${snapshotPath}.segments`, fail);
    validateStatItems(snapshot.characteristics, `${snapshotPath}.characteristics`, 10, fail);
    validateStatItems(snapshot.skills, `${snapshotPath}.skills`, 100, fail);
  }
};

export const validateKnownAppMetaValue = (
  key: string,
  value: unknown,
  fail: ValidationFailure
): void => {
  const path = `appMeta.${key}`;
  switch (key) {
    case TEMPLATES_KEY:
      if (!validTemplates(value)) fail(`${path} contains invalid templates.`);
      return;
    case 'interfaceTheme':
      requireEnum(value, ['classic', 'elegant', 'vault', 'handwritten', 'hud', 'instrument', 'studio3d'], path, fail);
      return;
    case 'appOrientationMode':
      requireEnum(value, ['auto', 'portrait', 'landscape'], path, fail);
      return;
    case 'handwrittenBackground':
      if (value === null) return;
      if (typeof value === 'string' && BASE64_IMAGE_DATA_URL.test(value)) return;
      fail(`${path} must be null or a base64 image data URL.`);
    case 'progressTab':
      requireEnum(value, ['skills', 'shop', 'analytics'], path, fail);
      return;
    case 'appLocale':
      requireEnum(value, ['ru', 'en'], path, fail);
      return;
    case 'petEnabled':
      if (typeof value !== 'boolean') fail(`${path} must be a boolean.`);
      return;
    case 'elegantProgressRingEnabled':
      if (typeof value !== 'boolean') fail(`${path} must be a boolean.`);
      return;
    case 'elegantSoundsEnabled':
    case 'studioRealisticLighting':
    case 'studioCompletionLiquid':
    case 'studioTouchDragEnabled':
    case 'studioDeviceTiltEnabled':
      if (typeof value !== 'boolean') fail(`${path} must be a boolean.`);
      return;
    case 'elegantInterfaceScale':
      if (value !== 90 && value !== 100 && value !== 110 && value !== 120) {
        fail(`${path} must be one of 90, 100, 110, or 120.`);
      }
      return;
    case 'petMotionMode':
      requireEnum(value, ['full', 'reduced', 'static'], path, fail);
      return;
    case 'petPosition': {
      if (value === null) return;
      const position = requireRecord(value, path, fail);
      if (!Number.isFinite(position.left) || !Number.isFinite(position.top)) {
        fail(`${path} must contain finite left and top values.`);
      }
      return;
    }
    case 'reminderSettings':
      validateReminderSettings(value, path, fail);
      return;
    case 'pinnedRewards':
      validateStringArray(value, path, fail);
      return;
    case 'tetris.records':
      validateTetrisRecords(value, path, fail);
      return;
    case 'tetris.skin':
      requireEnum(value, ['cat', 'heart', 'paw', 'star'], path, fail);
      return;
    case 'notes':
      validateNotes(value, path, fail);
      return;
    case 'notesSortMode':
      requireEnum(value, ['manual', 'rarity', 'createdAt'], path, fail);
      return;
    case 'notesBootstrapVersion':
      requireSafeInteger(value, path, 0, Number.MAX_SAFE_INTEGER, fail);
      return;
    case 'balanceWheel': {
      const wheel = requireRecord(value, path, fail);
      validateWheelSegments(wheel.segments, `${path}.segments`, fail);
      return;
    }
    case 'skillsStats': {
      const stats = requireRecord(value, path, fail);
      validateStatItems(stats.characteristics, `${path}.characteristics`, 10, fail);
      validateStatItems(stats.skills, `${path}.skills`, 100, fail);
      return;
    }
    case 'skillsGoals': {
      const goals = requireRecord(value, path, fail);
      validateNumberMap(goals.characteristics, `${path}.characteristics`, 10, fail);
      validateNumberMap(goals.skills, `${path}.skills`, 100, fail);
      return;
    }
    case 'skillsNotes': {
      const notes = requireRecord(value, path, fail);
      validateStringMap(notes.characteristics, `${path}.characteristics`, fail);
      validateStringMap(notes.skills, `${path}.skills`, fail);
      return;
    }
    case 'skillsSnapshots':
      validateSkillsSnapshots(value, path, fail);
      return;
    case 'skillsLayout': {
      const layout = requireRecord(value, path, fail);
      if (typeof layout.showAdvanced !== 'boolean') fail(`${path}.showAdvanced must be a boolean.`);
      return;
    }
    case 'streakOverride': {
      const streak = requireRecord(value, path, fail);
      requireSafeInteger(streak.currentCount, `${path}.currentCount`, 0, Number.MAX_SAFE_INTEGER, fail);
      requireSafeInteger(streak.bestCount, `${path}.bestCount`, 0, Number.MAX_SAFE_INTEGER, fail);
      return;
    }
    default:
      return;
  }
};

export const isUnsafeAppMetaKey = (key: string): boolean =>
  !key.trim() || PROTOTYPE_SENSITIVE_KEYS.has(key);
