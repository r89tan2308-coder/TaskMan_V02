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
    rewards: { get: vi.fn(), update: vi.fn(), delete: vi.fn() },
    appMeta: { get: vi.fn(), put: vi.fn() },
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
import { EditConflictError } from './editConflict';
import { removeReward, setRewardPin, updateReward } from './rewardsService';
import { RestoreConflictError } from './restoreVersion';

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
      purchaseReward(makeReward(), null, now),
      purchaseReward(makeReward(), null, now)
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

    const displayed = makeReward({ cost: 1, repeatable: false });
    await purchaseReward(displayed, null, now);
    await expect(purchaseReward(displayed, null, now)).rejects.toMatchObject({
      code: 'already-purchased'
    });
  });

  it('charges a repeatable reward again only when its cooldown expires', async () => {
    const reward = makeReward({ cost: 5, cooldownHours: 1 });
    harness.state.rewards.set(reward.id, reward);
    harness.state.events = [fundingEvent(10)];
    await purchaseReward(reward, null, now);
    await expect(purchaseReward(reward, null, new Date(now.getTime() + 3_599_999)))
      .rejects.toMatchObject({ code: 'cooldown-active' });
    await expect(purchaseReward(reward, null, new Date(now.getTime() + 3_600_000)))
      .resolves.toMatchObject({ balanceAfter: 0 });
    expect(harness.addEvent).toHaveBeenCalledTimes(2);
  });

  it('does not write a ledger event when funds are insufficient', async () => {
    harness.state.events = [fundingEvent(2)];

    await expect(purchaseReward(makeReward(), null, now)).rejects.toBeInstanceOf(RewardPurchaseError);
    expect(harness.state.events).toEqual([fundingEvent(2)]);
    expect(harness.addEvent).not.toHaveBeenCalled();
  });

  it.each([{ cost: 2 }, { name: 'Old' }, { repeatable: false }, { cooldownHours: 2 }])(
    'does not charge XP when the displayed terms have changed (%j)', async (displayed) => {
      harness.state.events = [fundingEvent(10)];
      await expect(purchaseReward(makeReward(displayed), null, now)).rejects.toMatchObject({ code: 'reward-changed' });
      expect(harness.addEvent).not.toHaveBeenCalled();
    }
  );

  it('rejects a stale purchase even if the restored reward looks identical', async () => {
    harness.db.appMeta.get.mockResolvedValueOnce({ value: 'restored' });
    await expect(purchaseReward(makeReward(), null, now)).rejects.toBeInstanceOf(RestoreConflictError);
    expect(harness.addEvent).not.toHaveBeenCalled();
  });

  it('merges name and cost but does not overwrite concurrent terms or delete an edited reward', async () => {
    const displayed = makeReward({ cost: 1 });
    await updateReward(displayed, { ...displayed, name: 'Coffee' }, null);
    expect(harness.db.rewards.update).toHaveBeenCalledWith(displayed.id, expect.objectContaining({ name: 'Coffee', cost: 6 }));
    await expect(updateReward(displayed, { ...displayed, cost: 3 }, null)).rejects.toBeInstanceOf(EditConflictError);
    await expect(removeReward(displayed, null)).rejects.toBeInstanceOf(EditConflictError);
    expect(harness.db.rewards.update).toHaveBeenCalledOnce();
    expect(harness.db.rewards.delete).not.toHaveBeenCalled();
  });

  it('treats repeatability and the repeat interval as one decision', async () => {
    harness.state.rewards.set('reward-1', makeReward({ cooldownHours: 4 }));
    await expect(updateReward(makeReward(), makeReward({ repeatable: false }), null)).rejects.toBeInstanceOf(EditConflictError);
    expect(harness.db.rewards.update).not.toHaveBeenCalled();
  });

  it('never recreates or pins a deleted reward', async () => {
    harness.state.rewards.clear();
    await expect(updateReward(makeReward(), makeReward(), null)).rejects.toBeInstanceOf(EditConflictError);
    await expect(setRewardPin(makeReward(), true, null)).rejects.toBeInstanceOf(EditConflictError);
    expect(harness.db.rewards.update).not.toHaveBeenCalled();
    expect(harness.db.appMeta.put).not.toHaveBeenCalled();
  });

  it('cleans up the latest pins atomically during deletion', async () => {
    harness.db.appMeta.get.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ value: ['other', 'reward-1'] });
    await removeReward(makeReward(), null);
    expect(harness.db.appMeta.put).toHaveBeenCalledWith(expect.objectContaining({ key: 'pinnedRewards', value: ['other'] }));
    expect(harness.db.rewards.delete).toHaveBeenCalledWith('reward-1');
  });
});
