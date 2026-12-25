import { describe, expect, it } from 'vitest';
import type { LedgerEvent } from '../entities/ledger/types';
import type { Reward } from '../entities/reward/types';
import { lastRewardPurchases, nextRewardGoal, rewardStatus } from './rewardAvailability';

const time = '2026-12-25T10:00:00Z';
const now = Date.parse(time);
const ticket: Reward = {
  id: 'ticket', name: 'Cinema', cost: 5, repeatable: false, createdAt: time, updatedAt: time
};
const tea = { ...ticket, id: 'tea', cost: 10, repeatable: true };
const purchase: LedgerEvent = {
  id: '1', rewardId: ticket.id, kind: 'reward', deltaXp: -5, createdAt: time
};

function goal(rewards: Reward[], pins: string[], events: LedgerEvent[], xp: number) {
  const history = lastRewardPurchases(events);
  const statuses = new Map(rewards.map(r => [r.id, rewardStatus(r, history, xp, now)]));
  return nextRewardGoal(rewards, pins, statuses);
}

describe('reward availability', () => {
  it('uses the purchase ledger, independent of balance, edits to name or price, and pins', () => {
    const renamed = { ...ticket, name: 'Film', cost: 1 };
    for (const xp of [0, 5, 15]) {
      expect(goal([renamed], [ticket.id], [purchase], xp)).toBeNull();
      expect(goal([ticket, tea], [ticket.id], [purchase], xp)).toBe(tea);
    }
    expect(goal([ticket], [], [{ ...purchase, kind: 'adjustment' }], 5)).toBe(ticket);
    expect(goal([ticket], [], [], 5)).toBe(ticket);
  });

  it('keeps eligible pins and the nearest target before falling back to an earned reward', () => {
    expect(goal([ticket, tea], ['missing', tea.id], [], 0)).toBe(tea);
    expect(goal([ticket, tea], [], [], 0)).toBe(ticket);
    expect(goal([ticket, tea], [], [], 5)).toBe(tea);
    expect(goal([ticket, tea], [], [], 10)).toBe(tea);
    expect(goal([tea], [], [{ ...purchase, rewardId: tea.id }], 10)).toBe(tea);
  });

  it('uses the most recent valid purchase and unlocks at the exact end of the cooldown', () => {
    const limited = { ...ticket, repeatable: true, cooldownHours: 1 };
    const events = [purchase, { ...purchase, id: '2', createdAt: '2026-12-24T11:00:00Z' },
      { ...purchase, id: '3', createdAt: 'invalid' }];
    const history = lastRewardPurchases(events);
    expect(goal([limited, tea], [limited.id], events, 20)).toBe(tea);
    expect(rewardStatus(limited, history, 5, now + 3_599_999))
      .toEqual({ state: 'cooldown-active', remainingMs: 1 });
    expect(rewardStatus(limited, history, 5, now + 3_600_000).state).toBe('available');
    expect(rewardStatus(limited, history, 0, now + 3_600_000).state).toBe('insufficient-xp');
    expect(goal([ticket], [], [events[2]], 5)).toBeNull();
  });
});
