import { db } from '../db';
import { addEvent, listEvents } from '../db/repositories/ledgerRepo';
import { computeXpBalance } from '../logic/ledger';

export async function getXpBalance(): Promise<number> {
  const events = await listEvents();
  return computeXpBalance(events);
}

export function parseXpTarget(text: string): number | null {
  if (!text.trim()) return null;
  const target = Number(text);
  return Number.isSafeInteger(target) ? target : null;
}

// A manual edit sets an absolute balance. Never apply a delta based on a stale tab.
export function setXpBalance(expected: number, target: number) {
  return db.transaction('rw', db.ledgerEvents, async () => {
    const current = await getXpBalance();
    if (current !== expected) return { conflict: true, balance: current };
    const deltaXp = target - current;
    if (!Number.isSafeInteger(target) || !Number.isSafeInteger(deltaXp)) {
      throw new RangeError('Invalid XP adjustment');
    }
    if (deltaXp !== 0) {
      const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      await addEvent({
        id: `settings-${id}`,
        kind: 'adjustment',
        deltaXp,
        createdAt: new Date().toISOString(),
        note: 'xp-adjust'
      });
    }
    return { conflict: false, balance: target };
  });
}
