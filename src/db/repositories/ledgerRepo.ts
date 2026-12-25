import { db } from '../index';
import { LedgerEvent } from '../../entities/ledger/types';
import { linkedUndoIds } from '../../logic/taskEventHistory';

export const isProtectedLedgerEvent = (event: LedgerEvent) =>
  event.note === 'PROJECT_COMPLETION_BONUS' ||
  event.meta?.eventType === 'PROJECT_COMPLETION_BONUS';

export async function addEvent(event: LedgerEvent): Promise<void> {
  await db.ledgerEvents.add(event);
}

export async function listEvents(): Promise<LedgerEvent[]> {
  return db.ledgerEvents.orderBy('createdAt').toArray();
}

export async function listEventsForTask(taskId: string): Promise<LedgerEvent[]> {
  const events = await db.ledgerEvents.where('taskId').equals(taskId).toArray();
  return events.filter(event => event.kind === 'task');
}

// Read every period for each candidate. A later targeted undo may reverse an older completion.
export async function listTaskEventsForCounts(taskIds: string[], totalTasks: number): Promise<LedgerEvent[]> {
  if (!taskIds.length) return [];
  // A single getAll on kind is faster than thousands of individual index lookups.
  if (taskIds.length >= 1000 && taskIds.length * 2 >= totalTasks) {
    return db.ledgerEvents.where('kind').equals('task').toArray();
  }
  // Dexie anyOf uses a cursor for each matching event. Use bounded batches of indexed getAll instead.
  const rows: LedgerEvent[] = [];
  const batchSize = 100;
  for (let offset = 0; offset < taskIds.length; offset += batchSize) {
    const batches = await Promise.all(taskIds.slice(offset, offset + batchSize).map(id =>
      db.ledgerEvents.where('taskId').equals(id).toArray()
    ));
    for (const batch of batches) {
      for (const event of batch) if (event.kind === 'task') rows.push(event);
    }
  }
  return rows;
}

export class LinkedLedgerEventError extends Error {}

export async function deleteEvent(eventId: string): Promise<void> {
  await db.transaction('rw', db.ledgerEvents, async () => {
    const event = await db.ledgerEvents.get(eventId);
    if (!event) return;
    if (isProtectedLedgerEvent(event)) throw new Error('Protected ledger event cannot be deleted');
    if (event.kind === 'task' && event.taskId) {
      const history = await listEventsForTask(event.taskId);
      if (linkedUndoIds(history).has(event.id)) throw new LinkedLedgerEventError();
    }
    await db.ledgerEvents.delete(eventId);
  });
}
