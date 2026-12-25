import { beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import type { AppMetaRecord } from '../db/schema';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Task } from '../entities/task/types';
import { listEvents, listTaskEventsForCounts } from '../db/repositories/ledgerRepo';
import { listTasks } from '../db/repositories/tasksRepo';
import { REMINDER_CLAIM_KEY } from '../db/repositories/appMetaRepo';
import { createReminderCounter, readTaskReturnCounts } from './taskReturnService';
import { getNotificationPermissionState, showSafeNotification } from './notificationService';
import {
  getReminderSettings,
  REMINDER_SETTINGS_META_KEY,
  runReminderCheck,
  updateReminderSettings
} from './reminderService';

const harness = vi.hoisted(() => {
  const records = new Map<string, AppMetaRecord>();
  const appMeta = {
    get: vi.fn(async (key: string) => structuredClone(records.get(key))),
    delete: vi.fn(async (key: string) => records.delete(key)),
    put: vi.fn(async (entry: AppMetaRecord) => {
      records.set(entry.key, structuredClone(entry));
    })
  };
  // IndexedDB serializes read/write transactions on the same store.
  let tail: Promise<unknown> = Promise.resolve();
  const transaction = vi.fn((_mode: string, _table: unknown, callback: () => Promise<unknown>) => {
    const result = tail.then(callback);
    tail = result.catch(() => undefined);
    return result;
  });
  return { records, db: {
    name: 'taskman', tasks: { name: 'tasks' }, ledgerEvents: { name: 'ledgerEvents' }, appMeta, transaction
  } };
});

vi.mock('../db', () => ({ db: harness.db }));
vi.mock('dexie', () => ({
  default: { on: { storagemutated: { subscribe: vi.fn(), unsubscribe: vi.fn() } } }
}));
vi.mock('../db/repositories/ledgerRepo', () => ({ listEvents: vi.fn(), listTaskEventsForCounts: vi.fn() }));
vi.mock('../db/repositories/tasksRepo', () => ({ listTasks: vi.fn() }));
vi.mock('./notificationService', () => ({
  getNotificationPermissionState: vi.fn(),
  showSafeNotification: vi.fn()
}));

const at = (hour: number, minute = 0) => new Date(2026, 2, 10, hour, minute);
const task: Task = {
  id: 'today', title: 'Today', bucket: 'today', rarity: 'common', periodicity: 'one-time',
  createdAt: at(8).toISOString(), updatedAt: at(8).toISOString()
};
const done: LedgerEvent = {
  id: 'event', taskId: task.id, kind: 'task', deltaXp: 2, note: 'TASK_DONE',
  createdAt: at(8).toISOString()
};

beforeEach(() => {
  harness.records.clear();
  vi.clearAllMocks();
  vi.mocked(getNotificationPermissionState).mockReturnValue('granted');
  vi.mocked(showSafeNotification).mockResolvedValue(true);
  vi.mocked(listTasks).mockResolvedValue([]);
  vi.mocked(listTaskEventsForCounts).mockResolvedValue([]);
});

describe('reminder settings across tabs', () => {
  it('retains both concurrent patches to a previously empty store', async () => {
    await Promise.all([
      updateReminderSettings({ morningCheckInTime: '07:45' }),
      updateReminderSettings({ eveningReviewEnabled: true })
    ]);
    expect(await getReminderSettings()).toMatchObject({
      morningCheckInTime: '07:45', eveningReviewEnabled: true
    });
    expect(harness.db.transaction).toHaveBeenCalledWith('rw', harness.db.appMeta, expect.any(Function));
  });

  it('preserves edits and other timestamps made while notification delivery was pending', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    let finishDelivery: (shown: boolean) => void;
    const delivery = new Promise<boolean>(resolve => { finishDelivery = resolve; });
    vi.mocked(showSafeNotification).mockReturnValueOnce(delivery);
    const pending = runReminderCheck(at(20));
    await vi.waitFor(() => expect(showSafeNotification).toHaveBeenCalledOnce());
    await updateReminderSettings({
      eveningReviewEnabled: false,
      eveningReviewTime: '22:30',
      lastNotificationShownAt: { overdueReminder: at(20, 1).toISOString() }
    });
    finishDelivery(true);
    await pending;
    expect(await getReminderSettings()).toMatchObject({
      eveningReviewEnabled: false,
      eveningReviewTime: '22:30',
      lastNotificationShownAt: {
        overdueReminder: at(20, 1).toISOString(), eveningReview: at(20).toISOString()
      }
    });
  });

  it('a concurrent check cannot dispatch again while the first delivery is pending', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    vi.mocked(showSafeNotification).mockImplementationOnce(async () => {
      await runReminderCheck(at(20, 1));
      return true;
    });
    await runReminderCheck(at(20));
    expect(showSafeNotification).toHaveBeenCalledOnce();
    expect(harness.records.has(REMINDER_CLAIM_KEY)).toBe(false);
    expect((await getReminderSettings()).lastNotificationShownAt.eveningReview)
      .toBe(at(20).toISOString());
  });

  it('respects a pending reservation when the second tab clock is slightly behind', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    const time = at(20).getTime();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(time);
    try {
      vi.mocked(showSafeNotification).mockImplementationOnce(async () => {
        clock.mockReturnValue(time - 250);
        await runReminderCheck(at(20));
        return true;
      });
      await runReminderCheck(at(20));
      expect(showSafeNotification).toHaveBeenCalledOnce();
      expect(harness.records.has(REMINDER_CLAIM_KEY)).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

  it('recovers from a reservation left far in the future after a clock correction', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    await harness.db.appMeta.put({
      key: REMINDER_CLAIM_KEY, value: { id: 'old-clock', expiresAt: Date.now() + 3_600_000 },
      updatedAt: at(19).toISOString()
    });
    await runReminderCheck(at(20));
    expect(showSafeNotification).toHaveBeenCalledOnce();
    expect(harness.records.has(REMINDER_CLAIM_KEY)).toBe(false);
  });

  it('retains a newer timestamp written by another client during delivery', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    vi.mocked(showSafeNotification).mockImplementationOnce(async () => {
      await updateReminderSettings({ lastNotificationShownAt: { eveningReview: at(20, 1).toISOString() } });
      return true;
    });
    await runReminderCheck(at(20));
    expect((await getReminderSettings()).lastNotificationShownAt.eveningReview)
      .toBe(at(20, 1).toISOString());
  });

  it('reclaims an expired reservation but never commits a delivery to restored data', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    await harness.db.appMeta.put({
      key: REMINDER_CLAIM_KEY, value: { id: 'closed-tab', expiresAt: Date.now() - 1 }, updatedAt: at(19).toISOString()
    });
    vi.mocked(showSafeNotification).mockImplementationOnce(async () => {
      harness.records.clear();
      await updateReminderSettings({ eveningReviewEnabled: true });
      return true;
    });
    await runReminderCheck(at(20));
    expect(showSafeNotification).toHaveBeenCalledOnce();
    expect((await getReminderSettings()).lastNotificationShownAt).toEqual({});
  });

  it('rechecks settings and cooldown in the write transaction after the task read', async () => {
    await updateReminderSettings({ morningCheckInEnabled: true });
    await runReminderCheck(at(9), async () => {
      await updateReminderSettings({ morningCheckInEnabled: false });
      return { badgeCount: 1, overdueIncompleteCount: 0, todayIncompleteCount: 1 };
    });
    expect(showSafeNotification).not.toHaveBeenCalled();
    expect(harness.records.has(REMINDER_CLAIM_KEY)).toBe(false);
  });

  it('does not recreate settings removed by a concurrent restore', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    vi.mocked(showSafeNotification).mockImplementationOnce(async () => {
      harness.records.delete(REMINDER_SETTINGS_META_KEY);
      return true;
    });
    await runReminderCheck(at(20));
    expect(harness.records.has(REMINDER_SETTINGS_META_KEY)).toBe(false);
  });
});

describe('reminder checks', () => {
  it('skips task history before the scheduled time and during the overdue cooldown', async () => {
    await updateReminderSettings({
      morningCheckInEnabled: true, eveningReviewEnabled: true, overdueReminderEnabled: true,
      lastNotificationShownAt: { overdueReminder: at(7).toISOString() }
    });
    await runReminderCheck(at(8, 59));
    expect(showSafeNotification).not.toHaveBeenCalled();
    expect(listTasks).not.toHaveBeenCalled();
    expect(listEvents).not.toHaveBeenCalled();
    expect(listTaskEventsForCounts).not.toHaveBeenCalled();
  });

  it('retries a failed evening notification without reading task history', async () => {
    await updateReminderSettings({ eveningReviewEnabled: true });
    vi.mocked(showSafeNotification).mockResolvedValueOnce(false);
    await runReminderCheck(at(20));
    expect((await getReminderSettings()).lastNotificationShownAt).toEqual({});
    await runReminderCheck(at(20, 1));
    await runReminderCheck(at(20, 2));
    expect(showSafeNotification).toHaveBeenCalledTimes(2);
    expect(listTasks).not.toHaveBeenCalled();
    expect(listEvents).not.toHaveBeenCalled();
    expect(listTaskEventsForCounts).not.toHaveBeenCalled();
  });

  it('preserves priority and reads counts only for eligible reminders', async () => {
    await updateReminderSettings({
      morningCheckInEnabled: true, eveningReviewEnabled: true, overdueReminderEnabled: true
    });
    vi.mocked(listTasks).mockResolvedValue([task, { ...task, id: 'late', deadline: at(9).toISOString() }]);
    for (const minute of [0, 1, 2, 3]) await runReminderCheck(at(20, minute));
    expect(vi.mocked(showSafeNotification).mock.calls.map(([message]) => message.tag)).toEqual([
      'taskman-morningCheckIn', 'taskman-overdueReminder', 'taskman-eveningReview'
    ]);
    expect(listTasks).toHaveBeenCalledTimes(2);
    expect(listEvents).not.toHaveBeenCalled();
    expect(listTaskEventsForCounts).toHaveBeenNthCalledWith(1, ['today', 'late'], 2);
    expect(listTaskEventsForCounts).toHaveBeenNthCalledWith(2, ['late'], 2);
  });
});

describe('task history reads for reminders and badges', () => {
  it('skips history entirely until an eligible task is overdue, including the exact deadline', async () => {
    await updateReminderSettings({ overdueReminderEnabled: true });
    vi.mocked(listTasks).mockResolvedValue([
      task,
      { ...task, id: 'archived', deadline: at(8).toISOString(), archived: true },
      { ...task, id: 'weekday', deadline: at(8).toISOString(), periodicity: 'daily', allowedWeekdays: [7] },
      { ...task, id: 'next', bucket: 'next', deadline: at(11).toISOString() }
    ]);
    const counter = createReminderCounter();
    try {
      for (const hour of [9, 10, 11]) await runReminderCheck(at(hour), counter.read);
      expect(listTasks).toHaveBeenCalledOnce();
      expect(listTaskEventsForCounts).not.toHaveBeenCalled();
      await runReminderCheck(at(11, 1), counter.read);
      expect(listTaskEventsForCounts).toHaveBeenCalledExactlyOnceWith(['next'], 4);
      expect(showSafeNotification).toHaveBeenCalledWith(expect.objectContaining({ tag: 'taskman-overdueReminder' }));
    } finally {
      counter.dispose();
    }
  });

  it('only reads newly due history when previous overdue tasks are already done', async () => {
    await updateReminderSettings({ overdueReminderEnabled: true });
    vi.mocked(listTasks).mockResolvedValue([
      { ...task, deadline: at(8, 30).toISOString() },
      { ...task, id: 'later', deadline: at(9, 1).toISOString() }
    ]);
    vi.mocked(listTaskEventsForCounts).mockResolvedValueOnce([done]);
    const counter = createReminderCounter();
    try {
      for (const minute of [0, 1, 2, 3]) await runReminderCheck(at(9, minute), counter.read);
      expect(listTaskEventsForCounts).toHaveBeenCalledTimes(2);
      expect(listTaskEventsForCounts).toHaveBeenNthCalledWith(1, [task.id], 2);
      expect(listTaskEventsForCounts).toHaveBeenNthCalledWith(2, ['later'], 2);
      expect(showSafeNotification).toHaveBeenCalledOnce();
    } finally {
      counter.dispose();
    }
  });

  it('reuses counts across minute ticks but invalidates on task and ledger writes in any tab', async () => {
    await updateReminderSettings({ morningCheckInEnabled: true });
    vi.mocked(listTasks).mockResolvedValue([task]);
    vi.mocked(listTaskEventsForCounts).mockResolvedValueOnce([done]);
    const counter = createReminderCounter();
    const changed = vi.mocked(Dexie.on.storagemutated.subscribe).mock.calls[0][0];
    try {
      await runReminderCheck(at(9), counter.read);
      changed({ 'idb://taskman/appMeta/': { d: 1, from: 'theme', to: 'theme' } });
      for (const minute of [1, 2, 3]) await runReminderCheck(at(9, minute), counter.read);
      expect(listTasks).toHaveBeenCalledOnce();
      expect(listTaskEventsForCounts).toHaveBeenCalledOnce();
      expect(showSafeNotification).not.toHaveBeenCalled();

      changed({ 'idb://taskman/tasks/bucket': { d: 1, from: 'next', to: 'today' } });
      vi.mocked(listTasks).mockResolvedValueOnce([{ ...task, bucket: 'next' }]);
      await runReminderCheck(at(9, 4), counter.read);
      expect(listTasks).toHaveBeenCalledTimes(2);
      expect(listTaskEventsForCounts).toHaveBeenCalledOnce();

      changed({ 'idb://taskman/ledgerEvents/:dels': { d: 1, from: done.id, to: done.id } });
      await runReminderCheck(at(9, 5), counter.read);
      expect(listTaskEventsForCounts).toHaveBeenCalledTimes(2);
      expect(showSafeNotification).toHaveBeenCalledOnce();
    } finally {
      counter.dispose();
    }
    expect(Dexie.on.storagemutated.unsubscribe).toHaveBeenCalledExactlyOnceWith(changed);
  });

  it('rechecks recurring tasks on a new local day, retaining one-time completions', async () => {
    const counter = createReminderCounter();
    vi.mocked(listTasks).mockResolvedValue([task, { ...task, id: 'daily', periodicity: 'daily', bucket: 'inbox' }]);
    vi.mocked(listTaskEventsForCounts).mockResolvedValue([done, { ...done, id: 'done-daily', taskId: 'daily' }]);
    const scope = { today: true, overdue: false };
    try {
      expect((await counter.read(at(23, 59), scope)).todayIncompleteCount).toBe(0);
      expect((await counter.read(at(24, 0), scope)).todayIncompleteCount).toBe(1);
      expect(listTaskEventsForCounts).toHaveBeenCalledTimes(2);
    } finally {
      counter.dispose();
    }
  });

  it('uses the same undo, skip and recurring deadline rules as Today for a fresh badge', async () => {
    vi.mocked(listTasks).mockResolvedValue([
      { ...task, deadline: at(8).toISOString() },
      { ...task, id: 'daily', periodicity: 'daily', bucket: 'next', deadline: at(-16).toISOString() },
      { ...task, id: 'missed' },
      { ...task, id: 'someday', bucket: 'backlog' }
    ]);
    vi.mocked(listTaskEventsForCounts).mockResolvedValue([
      { ...done, createdAt: at(-16).toISOString() },
      { ...done, id: 'undo', note: 'TASK_UNDO', deltaXp: -2, meta: { reversesEventId: done.id } },
      { ...done, taskId: 'daily', id: 'daily-event', createdAt: at(-16).toISOString() },
      { ...done, taskId: 'missed', id: 'missed-event', deltaXp: -1, note: 'TASK_MISSED' }
    ]);
    expect(await readTaskReturnCounts(at(9))).toEqual({
      badgeCount: 2, todayIncompleteCount: 0, overdueIncompleteCount: 2
    });
    expect(listTaskEventsForCounts).toHaveBeenCalledExactlyOnceWith([task.id, 'daily', 'missed'], 4);
    expect(listEvents).not.toHaveBeenCalled();
  });
});
