import { db } from '../db';
import { addEvent, listEvents } from '../db/repositories/ledgerRepo';
import type { LedgerEvent } from '../entities/ledger/types';
import { computeXpBalance } from '../logic/ledger';

export type RewardPurchaseErrorCode =
  | 'reward-not-found'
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

const getRewardPurchaseEvents = (events: LedgerEvent[], rewardId: string) =>
  events.filter((event) => event.kind === 'reward' && event.rewardId === rewardId);

export async function purchaseReward(
  rewardId: string,
  occurredAt = new Date()
): Promise<RewardPurchaseResult> {
  return db.transaction('rw', [db.rewards, db.ledgerEvents], async () => {
    const reward = await db.rewards.get(rewardId);
    if (!reward) throw new RewardPurchaseError('reward-not-found');

    const events = await listEvents();
    const balance = computeXpBalance(events);
    if (balance < reward.cost) throw new RewardPurchaseError('insufficient-xp');

    const purchases = getRewardPurchaseEvents(events, reward.id);
    if (reward.repeatable === false && purchases.length > 0) {
      throw new RewardPurchaseError('already-purchased');
    }

    const occurredAtMs = occurredAt.getTime();
    const cooldownMs =
      reward.repeatable !== false && reward.cooldownHours
        ? reward.cooldownHours * 60 * 60 * 1000
        : 0;
    if (cooldownMs > 0) {
      const lastPurchaseAt = purchases.reduce((latest, event) => {
        const timestamp = Date.parse(event.createdAt);
        return Number.isNaN(timestamp) ? latest : Math.max(latest, timestamp);
      }, Number.NEGATIVE_INFINITY);
      if (occurredAtMs - lastPurchaseAt < cooldownMs) {
        throw new RewardPurchaseError('cooldown-active');
      }
    }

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
