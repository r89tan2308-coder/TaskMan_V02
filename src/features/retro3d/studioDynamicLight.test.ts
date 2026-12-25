import { describe, expect, it } from 'vitest';
import {
  getStudioLightPosition,
  STUDIO_DYNAMIC_LIGHT,
  STUDIO_LIGHT_BASE_POSITION,
  STUDIO_LIGHT_POSITION_LIMITS,
  StudioLightScheduler
} from './studioDynamicLight';

describe('Studio viewpoint-driven top light', () => {
  it('starts from the existing top light and stays above the complete view envelope', () => {
    expect(getStudioLightPosition({ yaw: 0, pitch: 0 })).toEqual([-3, 6, 13]);
    expect(STUDIO_LIGHT_BASE_POSITION).toEqual([-3, 6, 13]);
    for (let yaw = -30; yaw <= 30; yaw += 2) for (let pitch = -20; pitch <= 30; pitch += 2) {
      const [x, y, z] = getStudioLightPosition({ yaw, pitch });
      expect(x).toBeGreaterThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.minX);
      expect(x).toBeLessThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.maxX);
      expect(y).toBeGreaterThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.minY);
      expect(y).toBeLessThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.maxY);
      expect(y).toBeGreaterThan(3.8);
      expect(z).toBe(13);
    }
  });

  it('maps yaw and pitch with a visible but bounded X/Y shift', () => {
    expect(getStudioLightPosition({ yaw: 12, pitch: 16 })[0]).toBeCloseTo(-6.36);
    expect(getStudioLightPosition({ yaw: 12, pitch: 16 })[1]).toBeCloseTo(8.88);
    expect(getStudioLightPosition({ yaw: -12, pitch: -6 })[0]).toBeCloseTo(0.36);
    expect(getStudioLightPosition({ yaw: -12, pitch: -6 })[1]).toBeCloseTo(4.92);
  });

  it('keeps the wider phone orbit within the safe existing light bounds', () => {
    for (const yaw of [-22, 22]) for (const pitch of [-12, 24]) {
      const [x, y, z] = getStudioLightPosition({ yaw, pitch });
      expect(x).toBeGreaterThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.minX);
      expect(x).toBeLessThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.maxX);
      expect(y).toBeGreaterThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.minY);
      expect(y).toBeLessThanOrEqual(STUDIO_LIGHT_POSITION_LIMITS.maxY);
      expect(z).toBe(13);
    }
  });

  it.each([NaN, Infinity, -Infinity])('cannot emit NaN light coordinates from invalid angle %s', (value) => {
    expect(getStudioLightPosition({ yaw: value, pitch: value })).toEqual([-3, 6, 13]);
  });
});

describe('Studio finite light scheduler', () => {
  const target = { yaw: 10, pitch: 12 };
  const interval = STUDIO_DYNAMIC_LIGHT.intervalMs;

  it('starts idle and does not schedule timers for tiny sensor noise', () => {
    const scheduler = new StudioLightScheduler();
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.update(0, { yaw: 0, pitch: 0 })).toBe(null);
    for (let now = 10; now <= 1000; now += 10) {
      expect(scheduler.update(now, { yaw: 0.04, pitch: -0.08 })).toBe(null);
    }
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.flush(5000)).toBe(null);
  });

  it('accumulates slow motion rather than discarding every tiny incremental step', () => {
    const scheduler = new StudioLightScheduler();
    expect(scheduler.update(0, { yaw: 0.05, pitch: 0 })).toBe(null);
    expect(scheduler.update(100, { yaw: 0.1, pitch: 0 })).toBe(null);
    expect(scheduler.update(200, { yaw: 0.15, pitch: 0 })).not.toBe(null);
  });

  it('emits a smoothed first pose then settles exactly in at most three steps', () => {
    const scheduler = new StudioLightScheduler();
    const first = scheduler.update(0, target)!;
    const final = getStudioLightPosition(target);
    expect(first).not.toEqual(final);
    expect(first[0]).toBeLessThan(-3);
    expect(first[0]).toBeGreaterThan(final[0]);
    expect(scheduler.pendingDeadline).toBeCloseTo(interval);
    const second = scheduler.flush(interval)!;
    expect(second[0]).toBeLessThan(first[0]);
    expect(second[0]).toBeGreaterThan(final[0]);
    expect(scheduler.flush(interval * 2)).toEqual(final);
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.flush(1000)).toBe(null);
    expect(scheduler.update(1100, target)).toBe(null);
  });

  it('caps a rapid event stream to 15 Hz without moving the deadline on each input', () => {
    const scheduler = new StudioLightScheduler();
    const emitted: number[] = [];
    for (let now = 0; now < 1000; now += 5) {
      if (scheduler.update(now, { yaw: 1 + now / 100, pitch: 2 })) emitted.push(now);
    }
    expect(emitted.length).toBeLessThanOrEqual(15);
    for (let index = 1; index < emitted.length; index += 1) {
      expect(emitted[index] - emitted[index - 1]).toBeGreaterThanOrEqual(interval - 0.000001);
    }
  });

  it('keeps one trailing deadline and flushes the latest view, including its final tiny adjustment', () => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(0, target);
    const latest = { yaw: -8.04, pitch: 4.06 };
    expect(scheduler.update(10, { yaw: -8, pitch: 4 })).toBe(null);
    expect(scheduler.pendingDeadline).toBeCloseTo(interval);
    expect(scheduler.update(20, latest)).toBe(null);
    let last = null;
    let trailingSteps = 0;
    while (scheduler.pendingDeadline !== null) {
      last = scheduler.flush(scheduler.pendingDeadline);
      trailingSteps += 1;
      expect(trailingSteps).toBeLessThanOrEqual(STUDIO_DYNAMIC_LIGHT.maxSmoothingSteps);
    }
    expect(last).toEqual(getStudioLightPosition(latest));
  });

  it('does not emit early if an owner timer wakes before the deadline', () => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(100, target);
    const deadline = scheduler.pendingDeadline;
    expect(scheduler.flush(101)).toBe(null);
    expect(scheduler.pendingDeadline).toBe(deadline);
    expect(scheduler.flush(deadline!)).not.toBe(null);
  });

  it('does not replay a burst of overdue frames after a delayed timer', () => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(0, target);
    expect(scheduler.flush(10_000)).not.toBe(null);
    expect(scheduler.pendingDeadline).toBeCloseTo(10_000 + interval);
    expect(scheduler.flush(10_000)).toBe(null);
    expect(scheduler.flush(10_000 + interval)).toEqual(getStudioLightPosition(target));
    expect(scheduler.pendingDeadline).toBe(null);
  });

  it('cancel drops stale targets but preserves the actual emitted pose and throttle clock', () => {
    const scheduler = new StudioLightScheduler();
    const first = scheduler.update(0, target)!;
    scheduler.cancel();
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.flush(10)).toBe(null);
    const emittedView = { yaw: target.yaw * STUDIO_DYNAMIC_LIGHT.smoothingFactor,
      pitch: target.pitch * STUDIO_DYNAMIC_LIGHT.smoothingFactor };
    expect(scheduler.update(20, emittedView)).toBe(null);
    expect(getStudioLightPosition(emittedView)).toEqual(first);
    expect(scheduler.update(30, { yaw: -5, pitch: 0 })).toBe(null);
    expect(scheduler.pendingDeadline).toBeCloseTo(interval);
  });

  it('reset is an explicit immediate return to the base with no stale trailing work', () => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(100, target);
    expect(scheduler.reset(110)).toEqual([-3, 6, 13]);
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.update(120, { yaw: 0, pitch: 0 })).toBe(null);
    expect(scheduler.flush(1000)).toBe(null);
  });

  it('rebases to an already-applied view without scheduling a redundant update', () => {
    const scheduler = new StudioLightScheduler();
    expect(scheduler.rebase(100, target)).toEqual(getStudioLightPosition(target));
    expect(scheduler.update(110, target)).toBe(null);
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.update(120, { yaw: 8, pitch: 7 })).toBe(null);
    expect(scheduler.pendingDeadline).toBeCloseTo(100 + interval);
  });

  it.each([NaN, Infinity, -Infinity, -1])('ignores invalid clocks %s without corrupting pending work', (now) => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(100, target);
    const deadline = scheduler.pendingDeadline;
    expect(scheduler.update(now, { yaw: -10, pitch: -4 })).toBe(null);
    expect(scheduler.flush(now)).toBe(null);
    expect(scheduler.pendingDeadline).toBe(deadline);
  });

  it('rejects stale timestamps and invalid sensor angles without jumping to the front', () => {
    const scheduler = new StudioLightScheduler();
    scheduler.update(100, target);
    const deadline = scheduler.pendingDeadline;
    expect(scheduler.update(99, { yaw: -10, pitch: -4 })).toBe(null);
    expect(scheduler.update(120, { yaw: NaN, pitch: 0 })).toBe(null);
    expect(scheduler.update(130, { yaw: 1, pitch: Infinity })).toBe(null);
    expect(scheduler.pendingDeadline).toBe(deadline);
    expect(scheduler.flush(deadline!)).not.toBe(null);
  });

  it('handles invalid rebase data without NaN positions or non-finite deadlines', () => {
    const scheduler = new StudioLightScheduler();
    expect(scheduler.rebase(NaN, { yaw: NaN, pitch: Infinity })).toEqual([-3, 6, 13]);
    expect(scheduler.pendingDeadline).toBe(null);
    expect(scheduler.update(10, target)).toBe(null);
    expect(Number.isFinite(scheduler.pendingDeadline)).toBe(true);
  });
});
