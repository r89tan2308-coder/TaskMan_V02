import { clampStudioView, STUDIO_VIEW_LIMITS, type StudioViewAngles } from './studioView';

export type StudioLightPosition = [number, number, number];
export const STUDIO_LIGHT_BASE_POSITION = Object.freeze([-3, 6, 13] as const);
export const STUDIO_DYNAMIC_LIGHT = Object.freeze({
  maxUpdatesPerSecond: 15,
  intervalMs: 1000 / 15,
  viewDeadzoneDegrees: 0.12,
  yawXScale: -0.28,
  pitchYScale: 0.18,
  smoothingFactor: 0.55,
  maxSmoothingSteps: 3
});
export const STUDIO_LIGHT_POSITION_LIMITS = Object.freeze({
  minX: STUDIO_LIGHT_BASE_POSITION[0] + STUDIO_VIEW_LIMITS.maxYaw * STUDIO_DYNAMIC_LIGHT.yawXScale,
  maxX: STUDIO_LIGHT_BASE_POSITION[0] + STUDIO_VIEW_LIMITS.minYaw * STUDIO_DYNAMIC_LIGHT.yawXScale,
  minY: STUDIO_LIGHT_BASE_POSITION[1] + STUDIO_VIEW_LIMITS.minPitch * STUDIO_DYNAMIC_LIGHT.pitchYScale,
  maxY: STUDIO_LIGHT_BASE_POSITION[1] + STUDIO_VIEW_LIMITS.maxPitch * STUDIO_DYNAMIC_LIGHT.pitchYScale,
  z: STUDIO_LIGHT_BASE_POSITION[2]
});

const viewDistance = (left: StudioViewAngles, right: StudioViewAngles) =>
  Math.max(Math.abs(left.yaw - right.yaw), Math.abs(left.pitch - right.pitch));
const validView = (view: StudioViewAngles) => Number.isFinite(view?.yaw) && Number.isFinite(view?.pitch);
const FRONT_VIEW: StudioViewAngles = { yaw: 0, pitch: 0 };
const TIME_EPSILON = 0.000001;
const POSITION_EPSILON = 0.0000001;

/** Modest bounded movement above the desk, independent of mouse/touch/sensor source. */
export function getStudioLightPosition(view: StudioViewAngles = FRONT_VIEW): StudioLightPosition {
  const angles = clampStudioView({ yaw: view?.yaw ?? 0, pitch: view?.pitch ?? 0 });
  return [
    STUDIO_LIGHT_BASE_POSITION[0] + angles.yaw * STUDIO_DYNAMIC_LIGHT.yawXScale,
    STUDIO_LIGHT_BASE_POSITION[1] + angles.pitch * STUDIO_DYNAMIC_LIGHT.pitchYScale,
    STUDIO_LIGHT_BASE_POSITION[2]
  ];
}

/**
 * Event-driven 15 Hz light throttle. Apply every returned position immediately.
 * The owner schedules at most one timeout for pendingDeadline, calls flush(),
 * then reschedules only if a deadline remains. A stationary target settles in
 * at most three emitted steps; the helper owns no timers, RAF or render loop.
 * Geometry/visibility shadow invalidation must remain independent of this class.
 */
export class StudioLightScheduler {
  private delivered: StudioViewAngles = { ...FRONT_VIEW };
  private target: StudioViewAngles | null = null;
  private step = 0;
  private deadline: number | null = null;
  private lastEmissionTime: number | null = null;
  private lastObservedTime = 0;

  get pendingDeadline(): number | null { return this.deadline; }

  private acceptTime(nowMs: number) {
    if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs < this.lastObservedTime) return false;
    this.lastObservedTime = nowMs;
    return true;
  }

  update(nowMs: number, view: StudioViewAngles): StudioLightPosition | null {
    if (!validView(view) || !this.acceptTime(nowMs)) return null;
    const next = clampStudioView(view);
    if (!this.target) {
      // Compare against the actually delivered view, so slow motion accumulates
      // across sub-deadzone events instead of getting lost forever.
      if (viewDistance(next, this.delivered) < STUDIO_DYNAMIC_LIGHT.viewDeadzoneDegrees) return null;
      this.step = 0;
      this.deadline = this.lastEmissionTime === null ? nowMs
        : Math.max(nowMs, this.lastEmissionTime + STUDIO_DYNAMIC_LIGHT.intervalMs);
    } else if (viewDistance(next, this.target) >= STUDIO_DYNAMIC_LIGHT.viewDeadzoneDegrees) {
      this.step = 0;
    }
    // While settling, retain even a sub-deadzone final change: the last flush
    // must land exactly on the newest requested view, not an earlier sample.
    this.target = next;
    return this.emit(nowMs);
  }

  flush(nowMs: number): StudioLightPosition | null {
    return this.acceptTime(nowMs) ? this.emit(nowMs) : null;
  }

  private emit(nowMs: number): StudioLightPosition | null {
    if (!this.target || this.deadline === null || nowMs + TIME_EPSILON < this.deadline) return null;
    const target = this.target;
    this.step += 1;
    const settle = this.step >= STUDIO_DYNAMIC_LIGHT.maxSmoothingSteps ||
      viewDistance(target, this.delivered) < STUDIO_DYNAMIC_LIGHT.viewDeadzoneDegrees;
    const next = settle ? { ...target } : {
      yaw: this.delivered.yaw + (target.yaw - this.delivered.yaw) * STUDIO_DYNAMIC_LIGHT.smoothingFactor,
      pitch: this.delivered.pitch + (target.pitch - this.delivered.pitch) * STUDIO_DYNAMIC_LIGHT.smoothingFactor
    };
    if (viewDistance(next, this.delivered) < POSITION_EPSILON) {
      this.cancel();
      return null;
    }
    this.delivered = next;
    this.lastEmissionTime = nowMs;
    this.target = settle ? null : target;
    this.deadline = settle ? null : nowMs + STUDIO_DYNAMIC_LIGHT.intervalMs;
    return getStudioLightPosition(next);
  }

  /**
   * Drop the queued target and smoothing steps, preserving the last emitted
   * pose and rate-limit clock. Re-enabling starts from the light actually on
   * screen, never a stale target. The owner must also clear its trailing timer.
   */
  cancel() {
    this.target = null;
    this.deadline = null;
    this.step = 0;
  }

  /** Immediately establish a pose; the owner applies this returned position. */
  rebase(nowMs: number, view: StudioViewAngles): StudioLightPosition {
    this.cancel();
    const safeTime = Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : this.lastObservedTime;
    this.delivered = clampStudioView({ yaw: view?.yaw ?? 0, pitch: view?.pitch ?? 0 });
    this.lastObservedTime = safeTime;
    this.lastEmissionTime = safeTime;
    return getStudioLightPosition(this.delivered);
  }

  /** Explicit resets are immediate and may bypass the ordinary 15 Hz throttle. */
  reset(nowMs = 0): StudioLightPosition {
    return this.rebase(nowMs, FRONT_VIEW);
  }
}
