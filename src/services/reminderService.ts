import { db } from '../db';
import { getAppMetaValue, REMINDER_CLAIM_KEY, setAppMetaValue } from '../db/repositories/appMetaRepo';
import { APP_LOCALE_META_KEY, isAppLocale } from '../i18n/appLocale';
import { reminderTranslations } from '../i18n/reminders';
import { createReminderCounter, readTaskReturnCounts } from './taskReturnService';
import { getNotificationPermissionState, showSafeNotification } from './notificationService';

export type ReminderType = 'eveningReview' | 'morningCheckIn' | 'overdueReminder';

export interface ReminderSettings {
  eveningReviewEnabled: boolean;
  eveningReviewTime: string;
  lastNotificationShownAt: Partial<Record<ReminderType, string>>;
  morningCheckInEnabled: boolean;
  morningCheckInTime: string;
  overdueReminderEnabled: boolean;
}

export const REMINDER_SETTINGS_META_KEY = 'reminderSettings';

const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  eveningReviewEnabled: false,
  eveningReviewTime: '20:00',
  lastNotificationShownAt: {},
  morningCheckInEnabled: false,
  morningCheckInTime: '09:00',
  overdueReminderEnabled: false
};

const OVERDUE_REMINDER_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const REMINDER_CHECK_INTERVAL_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeTime = (value: unknown, fallback: string) =>
  typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? value : fallback;

const normalizeLastShown = (value: unknown): Partial<Record<ReminderType, string>> => {
  if (!isRecord(value)) return {};
  const next: Partial<Record<ReminderType, string>> = {};
  for (const key of ['eveningReview', 'morningCheckIn', 'overdueReminder'] as ReminderType[]) {
    if (typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key]))) {
      next[key] = value[key];
    }
  }
  return next;
};

export const normalizeReminderSettings = (value: unknown): ReminderSettings => {
  if (!isRecord(value)) return { ...DEFAULT_REMINDER_SETTINGS };
  return {
    eveningReviewEnabled:
      typeof value.eveningReviewEnabled === 'boolean'
        ? value.eveningReviewEnabled
        : DEFAULT_REMINDER_SETTINGS.eveningReviewEnabled,
    eveningReviewTime: normalizeTime(
      value.eveningReviewTime,
      DEFAULT_REMINDER_SETTINGS.eveningReviewTime
    ),
    lastNotificationShownAt: normalizeLastShown(value.lastNotificationShownAt),
    morningCheckInEnabled:
      typeof value.morningCheckInEnabled === 'boolean'
        ? value.morningCheckInEnabled
        : DEFAULT_REMINDER_SETTINGS.morningCheckInEnabled,
    morningCheckInTime: normalizeTime(
      value.morningCheckInTime,
      DEFAULT_REMINDER_SETTINGS.morningCheckInTime
    ),
    overdueReminderEnabled:
      typeof value.overdueReminderEnabled === 'boolean'
        ? value.overdueReminderEnabled
        : DEFAULT_REMINDER_SETTINGS.overdueReminderEnabled
  };
};

export const getReminderSettings = async () =>
  normalizeReminderSettings(await getAppMetaValue<unknown>(REMINDER_SETTINGS_META_KEY));

export const saveReminderSettings = async (settings: ReminderSettings) => {
  await setAppMetaValue(REMINDER_SETTINGS_META_KEY, settings);
};

export const updateReminderSettings = (patch: Partial<ReminderSettings>) =>
  db.transaction('rw', db.appMeta, async () => {
    const current = await getReminderSettings();
    const next = normalizeReminderSettings({
      ...current,
      ...patch,
      lastNotificationShownAt: {
        ...current.lastNotificationShownAt,
        ...patch.lastNotificationShownAt
      }
    });
    await saveReminderSettings(next);
    return next;
  });

const getRuntimeReminderCopy = async () => {
  const savedLocale = await getAppMetaValue<unknown>(APP_LOCALE_META_KEY);
  return reminderTranslations[isAppLocale(savedLocale) ? savedLocale : 'ru'];
};

const timeHasPassedToday = (time: string, now: Date) => {
  const [hourRaw, minuteRaw] = time.split(':');
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return false;
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  return now.getTime() >= target.getTime();
};

const toLocalDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;

const wasShownToday = (settings: ReminderSettings, type: ReminderType, now: Date) => {
  const last = settings.lastNotificationShownAt[type];
  if (!last) return false;
  const parsed = new Date(last);
  return Number.isFinite(parsed.getTime()) && toLocalDateKey(parsed) === toLocalDateKey(now);
};

const isWithinCooldown = (
  settings: ReminderSettings,
  type: ReminderType,
  now: Date,
  cooldownMs: number
) => {
  const last = settings.lastNotificationShownAt[type];
  if (!last) return false;
  const parsed = Date.parse(last);
  return Number.isFinite(parsed) && now.getTime() - parsed < cooldownMs;
};

const isDue = (settings: ReminderSettings, type: ReminderType, now: Date) => {
  if (type === 'overdueReminder') {
    return settings.overdueReminderEnabled &&
      !isWithinCooldown(settings, type, now, OVERDUE_REMINDER_COOLDOWN_MS);
  }
  const morning = type === 'morningCheckIn';
  const enabled = morning ? settings.morningCheckInEnabled : settings.eveningReviewEnabled;
  const time = morning ? settings.morningCheckInTime : settings.eveningReviewTime;
  return enabled && timeHasPassedToday(time, now) && !wasShownToday(settings, type, now);
};

// Only one tab may dispatch at a time. A tab closed mid-delivery loses its
// reservation after two ticks. Never hold an IndexedDB transaction across a browser call.
const CLAIM_LIFETIME_MS = 2 * REMINDER_CHECK_INTERVAL_MS;
// Tabs can disagree slightly about the current time. Allow that difference
// when validating another tab's expiry, without extending the claim itself.
const CLAIM_CLOCK_SKEW_MS = 5_000;
type ReminderClaim = { id: string; expiresAt: number };
const readClaim = () => getAppMetaValue<ReminderClaim>(REMINDER_CLAIM_KEY);

const claimReminder = (type: ReminderType, now: Date) =>
  db.transaction('rw', db.appMeta, async () => {
    if (!isDue(await getReminderSettings(), type, now)) return;
    const previous = await readClaim();
    const clock = Date.now();
    if (previous && previous.expiresAt > clock &&
        previous.expiresAt <= clock + CLAIM_LIFETIME_MS + CLAIM_CLOCK_SKEW_MS) return;
    const claim: ReminderClaim = {
      id: globalThis.crypto?.randomUUID?.() ?? `${clock}-${Math.random()}`,
      expiresAt: clock + CLAIM_LIFETIME_MS
    };
    await setAppMetaValue(REMINDER_CLAIM_KEY, claim);
    return claim;
  });

const finishReminder = (claim: ReminderClaim, type: ReminderType, now: Date, shown: boolean) =>
  db.transaction('rw', db.appMeta, async () => {
    // A different tab may have acquired an expired claim, or restored another database.
    if ((await readClaim())?.id !== claim.id) return;
    await db.appMeta.delete(REMINDER_CLAIM_KEY);
    if (!shown) return;
    const current = await getAppMetaValue<ReminderSettings>(REMINDER_SETTINGS_META_KEY);
    if (!current) return;
    const lastShown = current.lastNotificationShownAt?.[type];
    if (lastShown && Date.parse(lastShown) >= now.getTime()) return;
    await saveReminderSettings({
      ...current,
      lastNotificationShownAt: {
        ...current.lastNotificationShownAt,
        [type]: now.toISOString()
      }
    });
  });

const maybeShowReminder = async (type: ReminderType, now: Date, title: string) => {
  const claim = await claimReminder(type, now);
  if (!claim) return;
  let shown = false;
  try {
    if (Date.now() < claim.expiresAt) {
      shown = await showSafeNotification({ tag: `taskman-${type}`, title });
    }
  } finally {
    await finishReminder(claim, type, now, shown);
  }
};

export const runReminderCheck = async (
  now = new Date(),
  readCounts: ReturnType<typeof createReminderCounter>['read'] = readTaskReturnCounts
) => {
  if (getNotificationPermissionState() !== 'granted') return;

  const settings = await getReminderSettings();
  const morningDue = isDue(settings, 'morningCheckIn', now);
  const overdueDue = isDue(settings, 'overdueReminder', now);
  const eveningDue = isDue(settings, 'eveningReview', now);
  if (!morningDue && !overdueDue && !eveningDue) return;

  const copy = await getRuntimeReminderCopy();
  if (morningDue || overdueDue) {
    const counts = await readCounts(now, { today: morningDue, overdue: overdueDue });
    if (morningDue && counts.todayIncompleteCount > 0) {
      return maybeShowReminder('morningCheckIn', now, copy.todayTasks(counts.todayIncompleteCount));
    }
    if (overdueDue && counts.overdueIncompleteCount > 0) {
      return maybeShowReminder('overdueReminder', now, copy.overdueTasks(counts.overdueIncompleteCount));
    }
  }
  if (eveningDue) {
    await maybeShowReminder('eveningReview', now, copy.eveningReview);
  }
};

export const startReminderRuntime = () => {
  if (typeof window === 'undefined') return () => undefined;
  let disposed = false;
  let checking = false;
  const counter = createReminderCounter();

  const tick = () => {
    if (disposed || checking) return;
    checking = true;
    void runReminderCheck(new Date(), counter.read)
      .catch(() => { /* Retry transient storage failures on the next tick. */ })
      .finally(() => { checking = false; });
  };

  tick();
  const intervalId = window.setInterval(tick, REMINDER_CHECK_INTERVAL_MS);
  return () => {
    disposed = true;
    counter.dispose();
    window.clearInterval(intervalId);
  };
};
