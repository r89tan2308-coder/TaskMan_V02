import type { LedgerEvent } from '../entities/ledger/types';
import type { Reward } from '../entities/reward/types';

export type RewardStatus =
  | { state: 'already-purchased' | 'insufficient-xp' | 'available' }
  | { state: 'cooldown-active'; remainingMs: number };

// A ledger entry still counts as a purchase even if its legacy date is unreadable.
export function lastRewardPurchases(events: readonly LedgerEvent[]) {
  const purchases = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== 'reward' || !event.rewardId) continue;
    const time = Date.parse(event.createdAt);
    const previous = purchases.get(event.rewardId) ?? -Infinity;
    purchases.set(event.rewardId, Number.isNaN(time) ? previous : Math.max(time, previous));
  }
  return purchases;
}

export function rewardStatus(
  reward: Reward, purchases: ReadonlyMap<string, number>, xp: number, now: number
): RewardStatus {
  const last = purchases.get(reward.id);
  if (last !== undefined) {
    if (reward.repeatable === false) return { state: 'already-purchased' };
    if (reward.cooldownHours && reward.cooldownHours > 0) {
      const remainingMs = reward.cooldownHours * 3_600_000 - (now - last);
      if (remainingMs > 0) return { state: 'cooldown-active', remainingMs };
    }
  }
  return { state: xp < reward.cost ? 'insufficient-xp' : 'available' };
}

export function nextRewardGoal(
  rewards: readonly Reward[], pins: readonly string[], statuses: ReadonlyMap<string, RewardStatus>
) {
  const eligible = rewards.filter(reward => {
    const state = statuses.get(reward.id)?.state;
    return reward.cost > 0 && (state === 'available' || state === 'insufficient-xp');
  });
  const byId = new Map(eligible.map(reward => [reward.id, reward]));
  const pinned = pins.map(id => byId.get(id)).filter((item): item is Reward => !!item);
  // Keep the existing goal order, falling back when no pin is currently usable.
  const pool = pinned.length ? pinned : eligible;
  pool.sort((a, b) => a.cost - b.cost);
  return pool.find(reward => statuses.get(reward.id)?.state === 'insufficient-xp')
    ?? pool[pool.length - 1] ?? null;
}
