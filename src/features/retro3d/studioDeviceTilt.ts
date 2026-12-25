import { clampStudioView, type StudioViewAngles } from './studioView';

export interface StudioDeviceTiltSample {
  beta: number | null;
  gamma: number | null;
  /** ScreenOrientation.angle, not a device alpha/compass heading. */
  screenAngle: number | null;
}

export const STUDIO_DEVICE_TILT = Object.freeze({
  sensitivity: 0.55,
  deadzoneDegrees: 0.7,
  smoothingTimeMs: 110,
  minOutputIntervalMs: 1000 / 30,
  minViewChangeDegrees: 0.035
});

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const normalizedAngle = (degrees: number) => ((degrees % 360) + 360) % 360;
const viewDistance = (a: StudioViewAngles, b: StudioViewAngles) =>
  Math.max(Math.abs(a.yaw - b.yaw), Math.abs(a.pitch - b.pitch));

/** Signed shortest displacement, so 179° → -179° is +2°, not -358°. */
export function studioWrappedAngleDelta(current: number, origin: number) {
  return normalizedAngle(normalizedAngle(current) - normalizedAngle(origin) + 180) - 180;
}

/**
 * W3C device axes remain in their natural orientation as the screen rotates.
 * beta rotates about device X, gamma about Y; screen angle is counter-clockwise.
 * Rotate the small calibrated tilt into screen axes, then move the viewpoint
 * opposite the device's yaw (as if looking into it), rather than spinning it.
 * https://www.w3.org/TR/orientation-event/#model
 * https://www.w3.org/TR/screen-orientation/#concepts
 */
export function studioTiltScreenAxes(betaDelta: number, gammaDelta: number, screenAngle: number): StudioViewAngles {
  const angle = normalizedAngle(screenAngle) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return {
    yaw: -gammaDelta * cosine - betaDelta * sine,
    pitch: betaDelta * cosine - gammaDelta * sine
  };
}

/**
 * Pure event-driven controller. Apply a returned view before the next update;
 * null means no render is needed. There are no listeners, timers or RAF loops.
 * Call recalibrate after reset/manual drag/visibility restore. A changed screen
 * angle or externally changed currentView also re-centres. Sensor silence does
 * not change the neutral pose: sparse readings still use the original anchor.
 */
export class StudioDeviceTilt {
  private anchor: { beta: number; gamma: number; screenAngle: number; view: StudioViewAngles } | null = null;
  private filtered: StudioViewAngles = { yaw: 0, pitch: 0 };
  private delivered: StudioViewAngles = { yaw: 0, pitch: 0 };
  private lastSampleTime = 0;
  private lastOutputTime = 0;

  recalibrate() {
    // The next valid sample, not a stale cached sensor reading, becomes zero.
    this.anchor = null;
  }

  update(
    sample: StudioDeviceTiltSample | null | undefined,
    currentView: StudioViewAngles,
    timeMs: number
  ): StudioViewAngles | null {
    if (!sample || !finite(sample.beta) || !finite(sample.gamma) || !finite(sample.screenAngle) ||
      !finite(timeMs) || timeMs < 0 || !finite(currentView.yaw) || !finite(currentView.pitch)) return null;

    const view = clampStudioView(currentView);
    const screenAngle = normalizedAngle(sample.screenAngle);
    if (this.anchor && timeMs < this.lastSampleTime) return null;
    const needsCalibration = !this.anchor ||
      Math.abs(studioWrappedAngleDelta(screenAngle, this.anchor.screenAngle)) > 0.01 ||
      viewDistance(view, this.delivered) > 0.00001;
    if (needsCalibration) {
      this.anchor = { beta: sample.beta, gamma: sample.gamma, screenAngle, view: { ...view } };
      this.filtered = { ...view };
      this.delivered = { ...view };
      this.lastSampleTime = timeMs;
      this.lastOutputTime = timeMs;
      return null;
    }
    if (timeMs === this.lastSampleTime) return null;

    const origin = this.anchor!;
    const axes = studioTiltScreenAxes(
      studioWrappedAngleDelta(sample.beta, origin.beta),
      studioWrappedAngleDelta(sample.gamma, origin.gamma),
      screenAngle
    );
    // A radial deadzone stays smooth across the threshold and treats diagonals
    // consistently. Its units are sensor degrees, before camera sensitivity.
    const magnitude = Math.hypot(axes.yaw, axes.pitch);
    const gain = magnitude <= STUDIO_DEVICE_TILT.deadzoneDegrees ? 0 :
      STUDIO_DEVICE_TILT.sensitivity * (magnitude - STUDIO_DEVICE_TILT.deadzoneDegrees) / magnitude;
    const target = clampStudioView({
      yaw: origin.view.yaw + axes.yaw * gain,
      pitch: origin.view.pitch + axes.pitch * gain
    });
    const elapsed = timeMs - this.lastSampleTime;
    const alpha = 1 - Math.exp(-elapsed / STUDIO_DEVICE_TILT.smoothingTimeMs);
    this.lastSampleTime = timeMs;
    this.filtered = clampStudioView({
      yaw: this.filtered.yaw + (target.yaw - this.filtered.yaw) * alpha,
      pitch: this.filtered.pitch + (target.pitch - this.filtered.pitch) * alpha
    });

    if (timeMs - this.lastOutputTime + 1e-6 < STUDIO_DEVICE_TILT.minOutputIntervalMs ||
      viewDistance(this.filtered, view) < STUDIO_DEVICE_TILT.minViewChangeDegrees) return null;

    this.lastOutputTime = timeMs;
    this.delivered = { ...this.filtered };
    return { ...this.delivered };
  }
}
