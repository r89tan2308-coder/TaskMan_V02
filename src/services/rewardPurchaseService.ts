import { db } from '../db';
import { addEvent, listEvents } from '../db/repositories/ledgerRepo';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Reward } from '../entities/reward/types';
import { computeXpBalance } from '../logic/ledger';
import { lastRewardPurchases, rewardStatus } from '../logic/rewardAvailability';
import { assertRestoreVersion } from './restoreVersion';
import { matchesReward } from './rewardsService';

export type RewardPurchaseErrorCode =
  | 'reward-not-found'
  | 'reward-changed'
  | 'insufficient-xp'
  | 'already-purchased'
  | 'cooldown-active';

export class RewardPurchaseError extends Error {
  constructor(public readonly code: RewardPurchaseErrorCode) {
    super(code);
    this.name = 'RewardPurchaseError';
  }
}

export interface RewardPurchaseResult {
  event: LedgerEvent;
  balanceAfter: number;
}

const generateId = (): string => {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : undefined;
  if (uuid) return uuid;
  const rand = Math.random().toString(16).slice(2);
  const time = Date.now().toString(16);
  return `${time}-${rand}-${Math.random().toString(16).slice(2, 10)}`;
};

export async function purchaseReward(
  displayed: Reward,
  restoreVersion: string | null,
  occurredAt = new Date()
): Promise<RewardPurchaseResult> {
  return db.transaction('rw', [db.rewards, db.ledgerEvents, db.appMeta], async () => {
    await assertRestoreVersion(restoreVersion);
    const reward = await db.rewards.get(displayed.id);
    if (!reward) throw new RewardPurchaseError('reward-not-found');
    if (!matchesReward(displayed, reward)) throw new RewardPurchaseError('reward-changed');

    const events = await listEvents();
    const balance = computeXpBalance(events);
    const status = rewardStatus(reward, lastRewardPurchases(events), balance, occurredAt.getTime());
    if (status.state !== 'available') throw new RewardPurchaseError(status.state);

    const event: LedgerEvent = {
      id: generateId(),
      kind: 'reward',
      rewardId: reward.id,
      deltaXp: -reward.cost,
      createdAt: occurredAt.toISOString(),
      note: 'purchase'
    };
    await addEvent(event);
    return { event, balanceAfter: balance + event.deltaXp };
  });
}
