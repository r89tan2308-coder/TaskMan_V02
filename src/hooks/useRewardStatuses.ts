import { useEffect, useMemo, useState } from 'react';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Reward } from '../entities/reward/types';
import { lastRewardPurchases, rewardStatus } from '../logic/rewardAvailability';

export function useRewardStatuses(rewards: Reward[], events: LedgerEvent[], xp: number) {
  const purchases = useMemo(() => lastRewardPurchases(events), [events]);
  const [tick, setTick] = useState(0);
  const statuses = useMemo(() => {
    const now = Date.now();
    return new Map(rewards.map(reward => [reward.id, rewardStatus(reward, purchases, xp, now)]));
  }, [rewards, purchases, xp, tick]);

  useEffect(() => {
    let delay = Infinity;
    for (const status of statuses.values()) {
      if (status.state === 'cooldown-active') delay = Math.min(delay, status.remainingMs, 60_000);
    }
    if (!Number.isFinite(delay)) return;
    const refresh = () => setTick(value => value + 1);
    const timer = window.setTimeout(refresh, delay);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [statuses]);
  return statuses;
}
