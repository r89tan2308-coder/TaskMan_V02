export interface StudioLiquidBurst {
  id: string;
  position: [number, number, number];
  endY: number;
}

export interface StudioLiquidConfirmation {
  id: string;
  taskId: string;
}

export interface StudioLiquidEventContext {
  enabled: boolean;
  reducedMotion: boolean;
  ready: boolean;
  layoutKey: string;
  nowMs: number;
}

export const STUDIO_LIQUID_EVENTS_LIMITS = {
  pendingCapacity: 12,
  seenCapacity: 64,
  ttlMs: 15_000
} as const;

interface PendingOrigin {
  position: [number, number, number];
  endY: number;
  layoutKey: string;
  atMs: number;
}

const validKey = (value: string) => typeof value === 'string' && value.trim().length > 0;
const validTime = (value: number) => Number.isFinite(value) && value >= 0;

/**
 * Joins an accepted 3D completion click with the application's persisted event.
 * Pointer-down, row removal and persistence failures are not confirmations.
 * All work is event-driven; stale origins need no timer or animation frame.
 */
export class StudioLiquidEvents {
  private readonly pending = new Map<string, PendingOrigin>();
  private readonly seen = new Set<string>();

  /** Call only for an accepted completion action, immediately before dispatch. */
  remember(
    taskId: string,
    position: readonly [number, number, number],
    endY: number,
    layoutKey: string,
    nowMs: number
  ): boolean {
    // An invalid replacement must not fall back to a previous click's origin.
    this.pending.delete(taskId);
    if (!validKey(taskId) || !validKey(layoutKey) || !validTime(nowMs)
      || !Array.isArray(position) || position.length !== 3
      || ![position[0], position[1], position[2]].every(Number.isFinite)
      || !Number.isFinite(endY)) return false;

    for (const [key, origin] of this.pending) {
      const elapsed = nowMs - origin.atMs;
      if (elapsed < 0 || elapsed >= STUDIO_LIQUID_EVENTS_LIMITS.ttlMs) this.pending.delete(key);
    }
    this.pending.set(taskId, { position: [position[0], position[1], position[2]], endY, layoutKey, atMs: nowMs });
    if (this.pending.size > STUDIO_LIQUID_EVENTS_LIMITS.pendingCapacity) {
      this.pending.delete(this.pending.keys().next().value!);
    }
    return true;
  }

  /**
   * The caller supplies feedback only after successful persistence. A new event
   * is consumed even when effects are disabled, so enabling them cannot replay it.
   */
  confirm(
    feedback: StudioLiquidConfirmation | null | undefined,
    context: StudioLiquidEventContext
  ): StudioLiquidBurst | null {
    if (!feedback || !validKey(feedback.id) || this.seen.has(feedback.id)) return null;
    this.seen.add(feedback.id);
    if (this.seen.size > STUDIO_LIQUID_EVENTS_LIMITS.seenCapacity) {
      this.seen.delete(this.seen.values().next().value!);
    }

    const origin = this.pending.get(feedback.taskId);
    this.pending.delete(feedback.taskId);
    if (!origin || !context.enabled || context.reducedMotion || !context.ready
      || !validTime(context.nowMs) || origin.layoutKey !== context.layoutKey) return null;
    const elapsed = context.nowMs - origin.atMs;
    if (elapsed < 0 || elapsed >= STUDIO_LIQUID_EVENTS_LIMITS.ttlMs) return null;
    return { id: feedback.id, position: [...origin.position], endY: origin.endY };
  }

  /** Cancel unconfirmed origins on teardown/mode changes; keep replay protection. */
  clearPending(): void {
    this.pending.clear();
  }
}
