export const STUDIO_PRESS_TIMING = { pressMs: 70, clickHoldMs: 95, releaseMs: 160 } as const;

export interface StudioPressProfile { y: number; z: number; scale: number }
export const STUDIO_PRESS_PROFILES = {
  key: { y: -0.065, z: -0.14, scale: 0.99 },
  completion: { y: -0.042, z: -0.105, scale: 0.985 },
  card: { y: -0.032, z: -0.07, scale: 0.996 }
} satisfies Record<string, StudioPressProfile>;

export function studioPressTransform(amount: number, profile: StudioPressProfile) {
  const travel = Math.max(0, Math.min(1, amount));
  return { y: profile.y * travel, z: profile.z * travel, scale: 1 + (profile.scale - 1) * travel };
}

/** A finite, time-based switch. Holding the bottom does not need more frames. */
export class StudioPressMotion {
  private held = false;
  private disabled = false;
  private reducedMotion = false;
  private pulseUntil = 0;
  private segment = { from: 0, to: 0, started: 0, duration: 0 };

  private amountAt(now: number) {
    const progress = this.segment.duration <= 0 ? 1
      : Math.max(0, Math.min(1, (now - this.segment.started) / this.segment.duration));
    return this.segment.from + (this.segment.to - this.segment.from) * (1 - (1 - progress) ** 3);
  }

  private target(to: number, now: number) {
    if (this.segment.to === to) return;
    this.segment = { from: this.amountAt(now), to, started: now,
      duration: to ? STUDIO_PRESS_TIMING.pressMs : STUDIO_PRESS_TIMING.releaseMs };
  }

  sample(now: number) {
    if (this.reducedMotion) return { amount: 0, needsFrame: false };
    if (!this.held && this.pulseUntil > 0 && now >= this.pulseUntil) {
      // Use the actual deadline, not the next RAF, so a backgrounded tab wakes
      // up settled instead of playing a stale interaction several seconds later.
      this.target(0, this.pulseUntil);
      this.pulseUntil = 0;
    }
    return {
      amount: this.amountAt(now),
      needsFrame: now < this.segment.started + this.segment.duration || (!this.held && this.pulseUntil > now)
    };
  }

  press(pressed: boolean, now: number) {
    this.sample(now);
    this.held = pressed && !this.disabled && !this.reducedMotion;
    if (this.reducedMotion) return;
    if (this.held) this.target(1, now);
    else if (this.pulseUntil <= now) this.target(0, now);
  }

  accept(now: number) {
    if (this.disabled) return false;
    if (this.reducedMotion) return true;
    this.sample(now);
    this.pulseUntil = now + STUDIO_PRESS_TIMING.clickHoldMs;
    this.target(1, now);
    return true;
  }

  setDisabled(disabled: boolean, now: number) {
    this.disabled = disabled;
    // Accepted clicks still finish their short acknowledgement if the action
    // immediately changes a key to disabled/pending. Unaccepted holds release.
    if (disabled) this.press(false, now);
  }

  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
    if (reduced) {
      this.held = false;
      this.pulseUntil = 0;
      this.segment = { from: 0, to: 0, started: 0, duration: 0 };
    }
  }

  cancel(now: number) {
    this.sample(now);
    this.held = false;
    this.pulseUntil = 0;
    this.target(0, now);
  }
}
