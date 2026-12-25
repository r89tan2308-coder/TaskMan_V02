import { describe, expect, it } from 'vitest';
import { STUDIO_LIQUID_EVENTS_LIMITS, StudioLiquidEvents } from './studioLiquidEvents';
import type { StudioLiquidEventContext } from './studioLiquidEvents';

const position: [number, number, number] = [1, 2, 0.7];
const feedback = { id: 'persisted-1', taskId: 'task-1' };
const context = (overrides: Partial<StudioLiquidEventContext> = {}): StudioLiquidEventContext => ({
  enabled: true, reducedMotion: false, ready: true, layoutKey: 'desk', nowMs: 500, ...overrides
});
const remember = (events: StudioLiquidEvents, taskId = 'task-1', nowMs = 100) =>
  events.remember(taskId, position, -3, 'desk', nowMs);

describe('Studio liquid persisted-event gate', () => {
  it('emits only when an accepted 3D origin meets its own persisted confirmation', () => {
    const events = new StudioLiquidEvents();
    expect(remember(events)).toBe(true);
    expect(events.confirm(null, context())).toBeNull();
    expect(events.confirm(undefined, context())).toBeNull();
    expect(events.confirm({ id: 'unrelated', taskId: 'another-task' }, context())).toBeNull();
    expect(events.confirm(feedback, context())).toEqual({ id: feedback.id, position, endY: -3 });
  });

  it('does not invent an origin for keyboard, DOM or external completions', () => {
    const events = new StudioLiquidEvents();
    expect(events.confirm(feedback, context())).toBeNull();
    remember(events);
    expect(events.confirm(feedback, context())).toBeNull();
  });

  it('never infers success from a failed action or the passage of time', () => {
    const events = new StudioLiquidEvents();
    remember(events);
    expect(events.confirm(null, context({ nowMs: 20_000 }))).toBeNull();
    expect(events.confirm(feedback, context({ nowMs: 20_000 }))).toBeNull();
  });

  it.each([
    { enabled: false }, { reducedMotion: true }, { ready: false }, { layoutKey: 'stacked' }
  ])('consumes ignored confirmation and origin instead of replaying on recovery: %j', (gate) => {
    const events = new StudioLiquidEvents();
    remember(events);
    expect(events.confirm(feedback, context(gate))).toBeNull();
    expect(events.confirm(feedback, context())).toBeNull();
    expect(events.confirm({ ...feedback, id: 'persisted-2' }, context())).toBeNull();
  });

  it('never reuses one origin for a second persisted event', () => {
    const events = new StudioLiquidEvents();
    remember(events);
    expect(events.confirm(feedback, context())).not.toBeNull();
    expect(events.confirm({ ...feedback, id: 'persisted-2' }, context())).toBeNull();
  });

  it('does not consume a newer click when React repeats an already-seen feedback prop', () => {
    const events = new StudioLiquidEvents();
    remember(events);
    events.confirm(feedback, context());
    remember(events, 'task-1', 600);
    expect(events.confirm(feedback, context({ nowMs: 700 }))).toBeNull();
    expect(events.confirm({ ...feedback, id: 'persisted-2' }, context({ nowMs: 800 }))).not.toBeNull();
  });

  it('accepts zero elapsed time and an origin just before the timeout', () => {
    for (const elapsed of [0, STUDIO_LIQUID_EVENTS_LIMITS.ttlMs - 1]) {
      const events = new StudioLiquidEvents();
      remember(events);
      expect(events.confirm(feedback, context({ nowMs: 100 + elapsed }))).not.toBeNull();
    }
  });

  it.each([99, 15_100, 50_000, NaN, Infinity, -Infinity, -1])(
    'rejects a stale, reversed or invalid confirmation clock %s and consumes its origin', (nowMs) => {
      const events = new StudioLiquidEvents();
      remember(events);
      expect(events.confirm(feedback, context({ nowMs }))).toBeNull();
      expect(events.confirm({ ...feedback, id: 'later' }, context())).toBeNull();
    }
  );

  it('uses the latest accepted click per task without mutating or retaining its input array', () => {
    const events = new StudioLiquidEvents();
    remember(events);
    const next: [number, number, number] = [3, 4, 5];
    events.remember('task-1', next, -2, 'desk', 300);
    next[0] = 99;
    const burst = events.confirm(feedback, context());
    expect(burst).toEqual({ id: feedback.id, position: [3, 4, 5], endY: -2 });
    expect(burst?.position).not.toBe(next);
  });

  it.each([NaN, Infinity, -Infinity])('rejects non-finite origin components/endY/timestamp %s', (bad) => {
    for (let axis = 0; axis < 3; axis++) {
      const events = new StudioLiquidEvents();
      remember(events);
      const invalid: [number, number, number] = [...position];
      invalid[axis] = bad;
      expect(events.remember('task-1', invalid, -3, 'desk', 100)).toBe(false);
      expect(events.confirm(feedback, context())).toBeNull();
    }
    const events = new StudioLiquidEvents();
    expect(events.remember('task-1', position, bad, 'desk', 100)).toBe(false);
    expect(events.remember('task-1', position, -3, 'desk', bad)).toBe(false);
    expect(events.confirm(feedback, context())).toBeNull();
  });

  it('rejects empty keys and invalid tuple lengths', () => {
    const events = new StudioLiquidEvents();
    expect(events.remember('', position, -3, 'desk', 100)).toBe(false);
    expect(events.remember('task-1', position, -3, ' ', 100)).toBe(false);
    expect(events.remember('task-1', position, -3, 'desk', -1)).toBe(false);
    expect(events.remember('task-1', [1, 2] as unknown as typeof position, -3, 'desk', 100)).toBe(false);
    expect(events.remember('task-1', [1, , 3] as unknown as typeof position, -3, 'desk', 100)).toBe(false);
    expect(events.confirm(feedback, context())).toBeNull();
  });

  it('retains only the 12 latest origins and refreshes a repeated task instead of evicting it', () => {
    const events = new StudioLiquidEvents();
    for (let index = 0; index < STUDIO_LIQUID_EVENTS_LIMITS.pendingCapacity; index++) {
      remember(events, `task-${index}`);
    }
    remember(events, 'task-0', 200);
    remember(events, 'task-new', 300);
    expect(events.confirm({ id: 'evicted', taskId: 'task-1' }, context())).toBeNull();
    expect(events.confirm({ id: 'refreshed', taskId: 'task-0' }, context())).not.toBeNull();
    expect(events.confirm({ id: 'newest', taskId: 'task-new' }, context())).not.toBeNull();
  });

  it('prunes expired and future-clock origins on the next accepted click', () => {
    for (const time of [99, 15_100]) {
      const events = new StudioLiquidEvents();
      remember(events);
      remember(events, 'next-task', time);
      expect(events.confirm(feedback, context({ nowMs: time }))).toBeNull();
    }
  });

  it('keeps only 64 seen IDs, while recent ignored confirmations cannot replay', () => {
    const events = new StudioLiquidEvents();
    for (let index = 0; index <= STUDIO_LIQUID_EVENTS_LIMITS.seenCapacity; index++) {
      events.confirm({ id: `event-${index}`, taskId: 'task-1' }, context({ enabled: false }));
    }
    remember(events);
    expect(events.confirm({ id: 'event-1', taskId: 'task-1' }, context())).toBeNull();
    expect(events.confirm({ id: 'event-64', taskId: 'task-1' }, context())).toBeNull();
    // Only the oldest ID leaves the bounded cache; emitting still needs this new origin.
    expect(events.confirm({ id: 'event-0', taskId: 'task-1' }, context())).not.toBeNull();
  });

  it('clears pending origins without clearing replay protection', () => {
    const events = new StudioLiquidEvents();
    remember(events);
    events.confirm(feedback, context());
    remember(events, 'task-2');
    events.clearPending();
    expect(events.confirm({ id: 'event-2', taskId: 'task-2' }, context())).toBeNull();
    remember(events);
    expect(events.confirm(feedback, context())).toBeNull();
  });
});
