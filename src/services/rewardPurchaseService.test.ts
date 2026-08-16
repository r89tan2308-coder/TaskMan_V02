import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Reward } from '../entities/reward/types';

const harness = vi.hoisted(() => {
  const state = {
    events: [] as LedgerEvent[],
    rewards: new Map<string, Reward>(),
    transactionDepth: 0,
    transactionTail: Promise.resolve() as Promise<unknown>
  };
  const db = {
    rewards: { get: vi.fn() },
    ledgerEvents: { name: 'ledgerEvents' },
    transaction: vi.fn()
  };
  return { state, db, addEvent: vi.fn(), listEvents: vi.fn() };
});

vi.mock('../db', () => ({ db: harness.db }));
vi.mock('../db/repositories/ledgerRepo', () => ({
  addEvent: harness.addEvent,
  listEvents: harness.listEvents
}));

import { purchaseReward, RewardPurchaseError } from './rewardPurchaseService';

const now = new Date('2026-07-25T12:00:00.000Z');

const makeReward = (overrides: Partial<Reward> = {}): Reward => ({
  id: 'reward-1',
  name: 'Tea break',
  cost: 6,
  repeatable: true,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  ...overrides
});

const fundingEvent = (deltaXp: number): LedgerEvent => ({
  id: `funding-${deltaXp}`,
  kind: 'adjustment',
  deltaXp,
  createdAt: new Date(now.getTime() - 60_000).toISOString(),
  note: 'funding'
});

const runTransaction = async <T>(callback: () => Promise<T>): Promise<T> => {
  const previousEvents = [...harness.state.events];
  harness.state.transactionDepth += 1;
  try {
    return await callback();
  } catch (error) {
    harness.state.events = previousEvents;
    throw error;
  } finally {
    harness.state.transactionDepth -= 1;
  }
};

describe('rewardPurchaseService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.state.events = [];
    harness.state.rewards = new Map([['reward-1', makeReward()]]);
    harness.state.transactionDepth = 0;
    harness.state.transactionTail = Promise.resolve();

    harness.db.rewards.get.mockImplementation(async (rewardId: string) =>
      harness.state.rewards.get(rewardId)
    );
    harness.listEvents.mockImplementation(async () => [...harness.state.events]);
    harness.addEvent.mockImplementation(async (event: LedgerEvent) => {
      expect(harness.state.transactionDepth).toBeGreaterThan(0);
      harness.state.events.push(event);
    });
    harness.db.transaction.mockImplementation(
      (_mode: string, _tables: unknown[], callback: () => Promise<unknown>) => {
        const transaction = harness.state.transactionTail.then(() => runTransaction(callback));
        harness.state.transactionTail = transaction.then(
          () => undefined,
          () => undefined
        );
        return transaction;
      }
    );
  });

  it('rechecks the balance in the transaction and prevents concurrent overspending', async () => {
    harness.state.events = [fundingEvent(10)];

    const results = await Promise.allSettled([
      purchaseReward('reward-1', now),
      purchaseReward('reward-1', now)
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({ code: 'insufficient-xp' })
    });
    expect(harness.state.events.filter((event) => event.kind === 'reward')).toHaveLength(1);
    expect(harness.state.events.reduce((sum, event) => sum + event.deltaXp, 0)).toBe(4);
  });

  it('prevents a one-time reward from being purchased twice', async () => {
    harness.state.rewards.set('reward-1', makeReward({ cost: 1, repeatable: false }));
    harness.state.events = [fundingEvent(10)];

    await purchaseReward('reward-1', now);
    await expect(purchaseReward('reward-1', now)).rejects.toMatchObject({
      code: 'already-purchased'
    });
  });

  it('does not write a ledger event when funds are insufficient', async () => {
    harness.state.events = [fundingEvent(2)];

    await expect(purchaseReward('reward-1', now)).rejects.toBeInstanceOf(RewardPurchaseError);
    expect(harness.state.events).toEqual([fundingEvent(2)]);
    expect(harness.addEvent).not.toHaveBeenCalled();
  });
});
