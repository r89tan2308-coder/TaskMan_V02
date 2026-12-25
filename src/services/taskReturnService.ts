import Dexie, { type ObservabilitySet } from 'dexie';
import { db } from '../db';
import { listTaskEventsForCounts } from '../db/repositories/ledgerRepo';
import { listTasks } from '../db/repositories/tasksRepo';
import {
  countOpenTaskReturns, getTaskReturnCounts, taskReturnGroup,
  type TaskReturnCounts, type TaskReturnScope
} from '../logic/taskReturnCounts';
import { buildTaskStatusById, getCurrentPeriodDeadline, isSameLocalDate } from '../logic/taskStatus';

type DailyCache = {
  day: Date;
  open: Map<string, boolean>;
  last?: { scope: TaskReturnScope; counts: TaskReturnCounts; until: number };
};

export async function readTaskReturnCounts(
  now: Date,
  scope: TaskReturnScope = { today: true, overdue: true },
  cache?: DailyCache
): Promise<TaskReturnCounts> {
  const last = cache?.last;
  if (last && now.getTime() <= last.until &&
      (!scope.today || last.scope.today) && (!scope.overdue || last.scope.overdue)) {
    return last.counts;
  }
  return db.transaction('r', [db.tasks, db.ledgerEvents], async () => {
    const tasks = await listTasks();
    let until = Infinity;
    const candidates = tasks.filter(task => {
      const group = taskReturnGroup(task, now);
      if (cache && group === 'today' && task.deadline) {
        const deadline = getCurrentPeriodDeadline(task, now);
        if (deadline) until = Math.min(until, deadline.getTime());
      }
      return group && scope[group];
    });
    const missing = cache ? candidates.filter(task => !cache.open.has(task.id)) : candidates;
    const events = missing.length
      ? await listTaskEventsForCounts(missing.map(task => task.id), tasks.length)
      : [];
    if (!cache) return getTaskReturnCounts(candidates, events, now);

    // Completion and skip are stable within a local day. The pending/overdue split is not.
    const status = buildTaskStatusById(missing, events, now);
    for (const task of missing) {
      cache.open.set(task.id, status[task.id] === 'pending' || status[task.id] === 'overdue');
    }
    const counts = countOpenTaskReturns(candidates, now, id => cache.open.get(id) === true);
    cache.last = { scope, counts, until };
    return counts;
  });
}

// Only the minute timer reuses observations. Manual checks and badge refreshes always read a
// fresh snapshot. Dexie delivers committed mutations from this tab and other tabs.
export function createReminderCounter() {
  let cache: DailyCache | undefined;
  const tables = [db.tasks, db.ledgerEvents].map(table => `idb://${db.name}/${table.name}/`);
  const invalidate = (parts: ObservabilitySet) => {
    if (Object.keys(parts).some(key => tables.some(prefix => key.startsWith(prefix)))) cache = undefined;
  };
  Dexie.on.storagemutated.subscribe(invalidate);
  return {
    read(now: Date, scope: TaskReturnScope) {
      if (!cache || !isSameLocalDate(cache.day, now) || cache.day.getTimezoneOffset() !== now.getTimezoneOffset()
          || now < cache.day) {
        cache = { day: now, open: new Map() };
      }
      cache.day = now;
      return readTaskReturnCounts(now, scope, cache);
    },
    dispose() {
      Dexie.on.storagemutated.unsubscribe(invalidate);
      cache = undefined;
    }
  };
}
