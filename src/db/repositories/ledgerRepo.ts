import { db } from '../index';
import { LedgerEvent } from '../../entities/ledger/types';

export const isProtectedLedgerEvent = (event: LedgerEvent) =>
  event.note === 'PROJECT_COMPLETION_BONUS' ||
  event.meta?.eventType === 'PROJECT_COMPLETION_BONUS';

export async function addEvent(event: LedgerEvent): Promise<void> {
  await db.ledgerEvents.add(event);
}

export async function listEvents(): Promise<LedgerEvent[]> {
  return db.ledgerEvents.orderBy('createdAt').toArray();
}

export async function deleteEvent(eventId: string): Promise<void> {
  const event = await db.ledgerEvents.get(eventId);
  if (event && isProtectedLedgerEvent(event)) {
    throw new Error('Protected ledger event cannot be deleted');
  }
  await db.ledgerEvents.delete(eventId);
}
