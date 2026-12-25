import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEvent } from '../../entities/ledger/types';

const mockDb = vi.hoisted(() => {
  const ordered = {
    toArray: vi.fn(async () => [])
  };
  const getRows = vi.fn<(field: string, value: string) => Promise<LedgerEvent[]>>();
  const ledgerEvents = {
    add: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    orderBy: vi.fn(() => ordered),
    where: vi.fn((field: string) => ({
      equals: (value: string) => ({ toArray: () => getRows(field, value) })
    }))
  };

  return {
    db: {
      ledgerEvents,
      transaction: vi.fn((_mode: string, _table: unknown, write: () => Promise<void>) => write())
    },
    ordered, getRows
  };
});

vi.mock('../index', () => ({
  db: mockDb.db
}));

import { deleteEvent, isProtectedLedgerEvent, LinkedLedgerEventError, listTaskEventsForCounts } from './ledgerRepo';

const makeEvent = (overrides: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id: 'event-1',
  kind: 'adjustment',
  deltaXp: 3,
  createdAt: '2026-06-26T08:00:00.000Z',
  ...overrides
});

describe('indexed task event reads', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('does not access the ledger without eligible IDs', async () => {
    expect(await listTaskEventsForCounts([], 5000)).toEqual([]);
    expect(mockDb.db.ledgerEvents.where).not.toHaveBeenCalled();
  });

  it('uses indexed task reads in batches and keeps only task history', async () => {
    const ids = Array.from({ length: 240 }, (_, i) => `task-${i}`);
    mockDb.getRows.mockImplementation(async (_field, taskId) => [
      makeEvent({ kind: 'task', taskId, id: taskId }), makeEvent({ taskId })
    ]);
    const events = await listTaskEventsForCounts(ids, 5000);
    expect(events.map(event => event.taskId)).toEqual(ids);
    expect(mockDb.getRows.mock.calls).toEqual(ids.map(id => ['taskId', id]));
    expect(mockDb.db.ledgerEvents.orderBy).not.toHaveBeenCalled();
  });

  it('uses one indexed task-kind read instead of issuing thousands of requests for broad coverage', async () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `task-${i}`);
    mockDb.getRows.mockResolvedValue([]);
    await listTaskEventsForCounts(ids, ids.length);
    expect(mockDb.getRows).toHaveBeenCalledExactlyOnceWith('kind', 'task');
    expect(mockDb.db.ledgerEvents.orderBy).not.toHaveBeenCalled();
  });
});

describe('ledgerRepo deleteEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('treats project completion bonus events as protected', () => {
    expect(
      isProtectedLedgerEvent(
        makeEvent({
          note: 'PROJECT_COMPLETION_BONUS'
        })
      )
    ).toBe(true);
    expect(
      isProtectedLedgerEvent(
        makeEvent({
          meta: { eventType: 'PROJECT_COMPLETION_BONUS' }
        })
      )
    ).toBe(true);
    expect(isProtectedLedgerEvent(makeEvent({ note: 'MANUAL_ADJUSTMENT' }))).toBe(false);
  });

  it('does not delete protected project completion bonus events', async () => {
    mockDb.db.ledgerEvents.get.mockResolvedValueOnce(
      makeEvent({
        note: 'PROJECT_COMPLETION_BONUS',
        meta: { eventType: 'PROJECT_COMPLETION_BONUS', projectId: 'project-1' }
      })
    );

    await expect(deleteEvent('event-1')).rejects.toThrow(/protected ledger event/i);

    expect(mockDb.db.ledgerEvents.get).toHaveBeenCalledWith('event-1');
    expect(mockDb.db.ledgerEvents.delete).not.toHaveBeenCalled();
  });

  it('deletes normal task and adjustment events', async () => {
    mockDb.db.ledgerEvents.get.mockResolvedValueOnce(makeEvent({ note: 'MANUAL_ADJUSTMENT' }));

    await deleteEvent('event-1');

    expect(mockDb.db.ledgerEvents.delete).toHaveBeenCalledWith('event-1');
  });

  it.each([true, false])('protects both sides of a reversal (explicit target %s)', async explicit => {
    const done = makeEvent({ id: 'done', kind: 'task', taskId: 't', note: 'TASK_DONE' });
    const undo = makeEvent({
      id: 'undo', kind: 'task', taskId: 't', note: 'TASK_UNDO', deltaXp: -3,
      createdAt: '2026-06-26T09:00:00.000Z', meta: explicit ? { reversesEventId: done.id } : {}
    });
    const later = makeEvent({ ...done, id: 'later', createdAt: '2026-06-26T10:00:00.000Z' });
    mockDb.getRows.mockResolvedValue([later, undo, done]);
    for (const event of [done, undo]) {
      mockDb.db.ledgerEvents.get.mockResolvedValueOnce(event);
      await expect(deleteEvent(event.id)).rejects.toBeInstanceOf(LinkedLedgerEventError);
    }
    expect(mockDb.db.ledgerEvents.delete).not.toHaveBeenCalled();
    mockDb.db.ledgerEvents.get.mockResolvedValueOnce(later);
    await deleteEvent(later.id);
    expect(mockDb.db.ledgerEvents.delete).toHaveBeenCalledWith('later');
  });
});
