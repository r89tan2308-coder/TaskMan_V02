import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEvent } from '../../entities/ledger/types';

const mockDb = vi.hoisted(() => {
  const ordered = {
    toArray: vi.fn(async () => [])
  };
  const ledgerEvents = {
    add: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    orderBy: vi.fn(() => ordered)
  };

  return {
    db: {
      ledgerEvents
    },
    ordered
  };
});

vi.mock('../index', () => ({
  db: mockDb.db
}));

import { deleteEvent, isProtectedLedgerEvent } from './ledgerRepo';

const makeEvent = (overrides: Partial<LedgerEvent> = {}): LedgerEvent => ({
  id: 'event-1',
  kind: 'adjustment',
  deltaXp: 3,
  createdAt: '2026-06-26T08:00:00.000Z',
  ...overrides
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
});
