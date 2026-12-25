import { describe, expect, it } from 'vitest';
import { STUDIO_DEVICE_TILT, StudioDeviceTilt, studioTiltScreenAxes, studioWrappedAngleDelta } from './studioDeviceTilt';
import type { StudioDeviceTiltSample } from './studioDeviceTilt';
import type { StudioViewAngles } from './studioView';

const sample = (beta = 45, gamma = 0, screenAngle = 0): StudioDeviceTiltSample => ({ beta, gamma, screenAngle });
const FRONT = { yaw: 0, pitch: 0 };

function settle(controller: StudioDeviceTilt, reading: StudioDeviceTiltSample, current = FRONT, start = 0, count = 30) {
  let view = { ...current };
  for (let index = 1; index <= count; index++) {
    view = controller.update(reading, view, start + index * 40) ?? view;
  }
  return view;
}

describe('Studio device tilt axes', () => {
  it.each([
    [0, -4, 10], [90, -10, -4], [180, 4, -10], [270, 10, 4],
    [-90, 10, 4], [360, -4, 10], [450, -10, -4]
  ])('maps device delta beta=10/gamma=4 into screen angle %i', (angle, yaw, pitch) => {
    const result = studioTiltScreenAxes(10, 4, angle);
    expect(result.yaw).toBeCloseTo(yaw, 12);
    expect(result.pitch).toBeCloseTo(pitch, 12);
  });

  it.each([
    [-179, 179, 2], [179, -179, -2], [-180, 180, 0], [359, 1, -2], [1, 359, 2]
  ])('takes the short wrapped delta %i from %i', (current, origin, expected) => {
    expect(studioWrappedAngleDelta(current, origin)).toBe(expected);
  });

  it('normalizes finite inputs before subtraction so extreme values cannot overflow', () => {
    const delta = studioWrappedAngleDelta(Number.MAX_VALUE, -Number.MAX_VALUE);
    expect(Number.isFinite(delta)).toBe(true);
    expect(delta).toBeGreaterThanOrEqual(-180);
    expect(delta).toBeLessThan(180);
  });
});

describe('Studio event-driven device tilt', () => {
  it('calibrates the first valid reading to the current view without a jump', () => {
    const controller = new StudioDeviceTilt();
    const current = { yaw: 5, pitch: -2 };
    expect(controller.update(sample(63, -17), current, 0)).toBeNull();
    expect(settle(controller, sample(63, -17), current)).toEqual(current);
    const moved = settle(controller, sample(73, -17), current, 1200);
    expect(moved.yaw).toBe(5);
    expect(moved.pitch).toBeCloseTo(-2 + 9.3 * 0.55, 1);
    expect(current).toEqual({ yaw: 5, pitch: -2 });
  });

  it.each([
    null, undefined, { beta: null, gamma: 1, screenAngle: 0 },
    { beta: 1, gamma: null, screenAngle: 0 }, { beta: 1, gamma: 1, screenAngle: null },
    { beta: NaN, gamma: 1, screenAngle: 0 }, { beta: 1, gamma: Infinity, screenAngle: 0 },
    { beta: 1, gamma: 1, screenAngle: NaN }
  ])('ignores unavailable/invalid sensor readings %#', (reading) => {
    const controller = new StudioDeviceTilt();
    expect(controller.update(reading, FRONT, 0)).toBeNull();
    expect(controller.update(sample(), FRONT, 40)).toBeNull();
    expect(controller.update(sample(), FRONT, 80)).toBeNull();
  });

  it('does not poison calibration with invalid or out-of-order timestamps', () => {
    const controller = new StudioDeviceTilt();
    expect(controller.update(sample(), FRONT, NaN)).toBeNull();
    expect(controller.update(sample(), FRONT, -1)).toBeNull();
    expect(controller.update(sample(), FRONT, 100)).toBeNull();
    expect(controller.update(sample(100, 20), FRONT, 90)).toBeNull();
    expect(controller.update(sample(100, 20), FRONT, 100)).toBeNull();
    expect(controller.update(sample(), FRONT, 140)).toBeNull();
  });

  it('keeps small resting-hand jitter inside the deadzone without requesting frames', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    for (let index = 1; index < 500; index++) {
      expect(controller.update(sample(45 + Math.sin(index) * 0.35, Math.cos(index) * 0.35), FRONT, index * 10)).toBeNull();
    }
  });

  it('smooths an event rather than jumping directly to the final target', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    const first = controller.update(sample(65, 0), FRONT, 40)!;
    expect(first.pitch).toBeGreaterThan(0);
    expect(first.pitch).toBeLessThan(19.3 * 0.55 / 2);
    const final = settle(controller, sample(65, 0), first, 40);
    expect(final.pitch).toBeCloseTo(19.3 * 0.55, 1);
  });

  it('uses the short beta displacement across ±180 degrees', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(179), FRONT, 0);
    const view = settle(controller, sample(-179));
    expect(view.pitch).toBeGreaterThan(0);
    expect(view.pitch).toBeLessThan(0.75);
    expect(view.yaw).toBe(0);
  });

  it('limits rendering to 30Hz even when the sensor supplies 240Hz readings', () => {
    const controller = new StudioDeviceTilt();
    let view = { ...FRONT };
    const emittedAt: number[] = [];
    controller.update(sample(), view, 0);
    for (let index = 1; index <= 240; index++) {
      const time = index * 1000 / 240;
      const next = controller.update(sample(45 + Math.sin(index / 40) * 15, 8), view, time);
      if (next) { view = next; emittedAt.push(time); }
    }
    expect(emittedAt.length).toBeGreaterThan(15);
    expect(emittedAt.length).toBeLessThanOrEqual(30);
    for (let index = 1; index < emittedAt.length; index++) {
      expect(emittedAt[index] - emittedAt[index - 1]).toBeGreaterThanOrEqual(STUDIO_DEVICE_TILT.minOutputIntervalMs - 1e-6);
    }
  });

  it('settles without continuing to request tiny imperceptible changes', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    const view = settle(controller, sample(55, -10));
    for (let index = 1; index <= 120; index++) {
      expect(controller.update(sample(55, -10), view, 1200 + index * 40)).toBeNull();
    }
  });

  it('keeps smoothing stable across different sensor event rates', () => {
    const run = (rate: number) => {
      const controller = new StudioDeviceTilt();
      let view: StudioViewAngles = { ...FRONT };
      controller.update(sample(), view, 0);
      for (let index = 1; index <= rate; index++) {
        view = controller.update(sample(57, -6), view, index * 1000 / rate) ?? view;
      }
      return view;
    };
    const slow = run(30);
    const fast = run(240);
    expect(Math.abs(slow.yaw - fast.yaw)).toBeLessThan(STUDIO_DEVICE_TILT.minViewChangeDegrees);
    expect(Math.abs(slow.pitch - fast.pitch)).toBeLessThan(STUDIO_DEVICE_TILT.minViewChangeDegrees);
  });

  it('recalibrates after reset, manual movement, rotation or visibility restore without jumping', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    const tilted = settle(controller, sample(60, -15));
    controller.recalibrate(); // Caller reset/visibility-restored hook.
    expect(controller.update(sample(75, 30), FRONT, 1240)).toBeNull();
    expect(controller.update(sample(75, 30), FRONT, 1280)).toBeNull();
    const manual = { yaw: -7, pitch: 8 };
    expect(controller.update(sample(75, 30), manual, 1320)).toBeNull();
    expect(controller.update(sample(-10, 40, 90), manual, 1360)).toBeNull();
    expect(controller.update(sample(-10, 40, 90), manual, 1400)).toBeNull();
    expect(tilted).not.toEqual(FRONT);
  });

  it('preserves the new screen-relative axes after rotation calibration', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    expect(controller.update(sample(0, 50, 90), FRONT, 40)).toBeNull();
    const moved = settle(controller, sample(10, 50, 90), FRONT, 40);
    expect(moved.yaw).toBeCloseTo(-5.115, 1);
    expect(moved.pitch).toBeCloseTo(0, 12);
  });

  it('moves on sparse readings without repeatedly treating each reading as a new neutral', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    let view = { ...FRONT };
    for (let index = 1; index <= 4; index++) {
      const next = controller.update(sample(45 + index * 4), view, index * 1500);
      expect(next).not.toBeNull();
      expect(next!.pitch).toBeGreaterThan(view.pitch);
      expect(next!.pitch).toBeCloseTo((index * 4 - STUDIO_DEVICE_TILT.deadzoneDegrees) * STUDIO_DEVICE_TILT.sensitivity, 3);
      view = next!;
    }
  });

  it('returns to the original neutral after silence while held at a tilted pose', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    const tilted = settle(controller, sample(60, -10));
    const held = controller.update(sample(60, -10), tilted, 3000) ?? tilted;
    expect(held.pitch).toBeGreaterThan(7);
    const neutral = controller.update(sample(), held, 5000);
    expect(neutral).not.toBeNull();
    expect(neutral!.yaw).toBeCloseTo(FRONT.yaw, 4);
    expect(neutral!.pitch).toBeCloseTo(FRONT.pitch, 4);
  });

  it('does not lock in the tilted view when the first reading after a pause is neutral', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    let view = { ...FRONT };
    for (let cycle = 0; cycle < 3; cycle++) {
      view = controller.update(sample(60, -10), view, cycle * 4000 + 1500) ?? view;
      expect(view.pitch).toBeGreaterThan(7);
      view = controller.update(sample(), view, cycle * 4000 + 3500) ?? view;
      expect(view.yaw).toBeCloseTo(FRONT.yaw, 4);
      expect(view.pitch).toBeCloseTo(FRONT.pitch, 4);
    }
  });

  it.each([[150, -80, 22, 24], [-100, 80, -22, -12]])(
    'clamps excessive beta=%i/gamma=%i movement inside the existing camera envelope', (beta, gamma, yaw, pitch) => {
      const controller = new StudioDeviceTilt();
      controller.update(sample(0), FRONT, 0);
      const view = settle(controller, sample(beta, gamma));
      expect(view.yaw).toBeCloseTo(yaw, 1);
      expect(view.pitch).toBeCloseTo(pitch, 1);
      expect(view.yaw).toBeGreaterThanOrEqual(-22);
      expect(view.yaw).toBeLessThanOrEqual(22);
      expect(view.pitch).toBeGreaterThanOrEqual(-12);
      expect(view.pitch).toBeLessThanOrEqual(24);
    }
  );

  it('copies returned views so caller mutation cannot corrupt the internal anchor', () => {
    const controller = new StudioDeviceTilt();
    controller.update(sample(), FRONT, 0);
    const next = controller.update(sample(60), FRONT, 40)!;
    const applied = { ...next };
    next.pitch = 100;
    const second = controller.update(sample(60), applied, 80)!;
    expect(second.pitch).toBeGreaterThan(applied.pitch);
    expect(second.pitch).toBeLessThan(5);
  });
});
