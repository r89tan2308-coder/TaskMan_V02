import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseXpTarget, setXpBalance } from './xpService';

const harness = vi.hoisted(() => ({
  transaction: vi.fn((_mode, _table, work) => work()),
  listEvents: vi.fn(),
  addEvent: vi.fn()
}));
vi.mock('../db', () => ({ db: { ledgerEvents: {}, transaction: harness.transaction } }));
vi.mock('../db/repositories/ledgerRepo', () => ({
  listEvents: harness.listEvents,
  addEvent: harness.addEvent
}));

describe('manual XP adjustments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.listEvents.mockResolvedValue([{ deltaXp: 100 }, { deltaXp: -10 }]);
  });

  it('distinguishes an explicit zero from a cleared field and rejects invalid values', () => {
    for (const text of ['', '  ', 'NaN', 'Infinity', '1.1', '9007199254740992']) {
      expect(parseXpTarget(text)).toBeNull();
    }
    expect(parseXpTarget('0')).toBe(0);
    expect(parseXpTarget(' 70 ')).toBe(70);
  });

  it('reports a conflict even if the draft still contains the original balance', async () => {
    for (const target of [100, 70]) {
      expect(await setXpBalance(100, target)).toEqual({ conflict: true, balance: 90 });
    }
    expect(harness.addEvent).not.toHaveBeenCalled();
  });

  it('only records the difference from the latest confirmed balance', async () => {
    await setXpBalance(90, 90);
    expect(await setXpBalance(90, 70)).toEqual({ conflict: false, balance: 70 });
    expect(harness.addEvent).toHaveBeenCalledOnce();
    expect(harness.addEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'adjustment', deltaXp: -20 }));
  });
});
