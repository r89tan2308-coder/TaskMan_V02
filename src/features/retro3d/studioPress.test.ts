import { describe, expect, it } from 'vitest';
import { STUDIO_PRESS_PROFILES, STUDIO_PRESS_TIMING, StudioPressMotion, studioPressTransform } from './studioPress';

describe('Studio physical switches', () => {
  it('gives even a zero-duration click a full visible press then a finite release', () => {
    const motion = new StudioPressMotion();
    motion.press(true, 100);
    motion.press(false, 100);
    expect(motion.accept(100)).toBe(true);
    expect(motion.sample(100 + STUDIO_PRESS_TIMING.pressMs).amount).toBe(1);
    expect(motion.sample(100 + STUDIO_PRESS_TIMING.clickHoldMs / 2).needsFrame).toBe(true);
    expect(motion.sample(500)).toEqual({ amount: 0, needsFrame: false });
  });

  it('stops frames when held fully down, then releases on pointerup', () => {
    const motion = new StudioPressMotion();
    motion.press(true, 100);
    expect(motion.sample(1000)).toEqual({ amount: 1, needsFrame: false });
    motion.press(false, 1000);
    expect(motion.sample(1040).amount).toBeGreaterThan(0);
    expect(motion.sample(1200)).toEqual({ amount: 0, needsFrame: false });
  });

  it('finishes accepted feedback even if its callback immediately sets pending/disabled', () => {
    const motion = new StudioPressMotion();
    motion.accept(100);
    motion.setDisabled(true, 100);
    expect(motion.sample(175).amount).toBe(1);
    expect(motion.accept(175)).toBe(false);
    expect(motion.sample(500)).toEqual({ amount: 0, needsFrame: false });
  });

  it('does not depress disabled controls and releases an unaccepted hold when disabled', () => {
    const motion = new StudioPressMotion();
    motion.setDisabled(true, 100);
    motion.press(true, 100);
    expect(motion.accept(100)).toBe(false);
    expect(motion.sample(1000)).toEqual({ amount: 0, needsFrame: false });
    motion.setDisabled(false, 1000);
    motion.press(true, 1000);
    motion.setDisabled(true, 1100);
    expect(motion.sample(1300)).toEqual({ amount: 0, needsFrame: false });
  });

  it.each(['drag', 'blur', 'pointercancel'])('cancels an in-flight click on %s with no permanent held state', () => {
    const motion = new StudioPressMotion();
    motion.press(true, 100);
    motion.accept(140);
    motion.cancel(150);
    expect(motion.sample(400)).toEqual({ amount: 0, needsFrame: false });
  });

  it('does not replay stale release animations after a suspended tab resumes', () => {
    const motion = new StudioPressMotion();
    motion.accept(100);
    expect(motion.sample(30_000)).toEqual({ amount: 0, needsFrame: false });
  });

  it('honors reduced motion while allowing semantic activation', () => {
    const motion = new StudioPressMotion();
    motion.press(true, 100);
    motion.setReducedMotion(true);
    expect(motion.accept(110)).toBe(true);
    expect(motion.sample(120)).toEqual({ amount: 0, needsFrame: false });
  });

  it('has a front-visible Y stroke without moving the sibling hit target or overshooting', () => {
    const full = studioPressTransform(1, STUDIO_PRESS_PROFILES.key);
    expect(full.y).toBeLessThanOrEqual(-0.05);
    expect(full.z).toBeLessThanOrEqual(-0.1);
    expect(studioPressTransform(-1, STUDIO_PRESS_PROFILES.key)).toEqual({ y: -0, z: -0, scale: 1 });
    expect(studioPressTransform(5, STUDIO_PRESS_PROFILES.key)).toEqual(full);
    expect(full.scale).toBeGreaterThan(0.97);
  });
});
