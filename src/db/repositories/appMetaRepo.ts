import { db } from '../index';

// A restore clears this local marker, invalidating undo actions in all open tabs.
export const TASK_UNDO_GENERATION = 'local.taskUndoGeneration';
// Shared by tabs but never portable. A restored database must discard pending deliveries.
export const REMINDER_CLAIM_KEY = 'local.reminderClaim';
// Unlike the lazy undo marker, this changes only when the whole database is replaced.
export const RESTORE_VERSION = 'local.restoreVersion';

export async function getAppMetaValue<T>(key: string): Promise<T | undefined> {
  const entry = await db.appMeta.get(key);
  return entry?.value as T | undefined;
}

export async function setAppMetaValue<T>(key: string, value: T): Promise<void> {
  await db.appMeta.put({
    key,
    value,
    updatedAt: new Date().toISOString()
  });
}
