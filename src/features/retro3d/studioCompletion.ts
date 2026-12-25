import { STUDIO_LIQUID } from './studioLiquidAnimation';
import type { Retro3DTaskBinding } from './types';

export const STUDIO_COMPLETION_MOTION = {
  rest: 0.27,
  pressed: 0.205,
  pressMs: 90,
  releaseMs: 180,
  clickHoldMs: 90
} as const;

/** Issued by the application only after its task event has been persisted. */
export interface StudioCompletionFeedback {
  id: string;
  taskId: string;
  message: string;
  xpDelta: number;
  completionEventId?: string;
  canUndo?: boolean;
  undoPending?: boolean;
  undoDisabled?: boolean;
}

export const STUDIO_COMPLETION_HOLD_MS = STUDIO_LIQUID.durationMs + 120;

/** Presentation only: persistence and counters never wait for this snapshot. */
export class StudioCompletionPresentation {
  private snapshot: Retro3DTaskBinding[] | null = null;
  private holds = new Map<string, { until: number; confirmed: boolean; sawPending: boolean }>();
  get nextDeadline() { return Math.min(...[...this.holds.values()].map((hold) => hold.until)); }
  get activeCount() { return this.holds.size; }
  capture(taskId: string, tasks: readonly Retro3DTaskBinding[], now: number) {
    if (!Number.isFinite(now) || now < 0 || this.holds.has(taskId) || this.holds.size >= 12 ||
      !tasks.some((task) => task.id === taskId && !task.completed && !task.pending && !task.disabled)) return false;
    if (!this.snapshot) this.snapshot = tasks.map((task) => ({ ...task }));
    this.holds.set(taskId, { until: now + 15_000, confirmed: false, sawPending: false });
    return true;
  }
  confirm(feedback: StudioCompletionFeedback, now: number) {
    const hold = this.holds.get(feedback.taskId);
    if (!hold || hold.confirmed || !Number.isFinite(now) || now >= hold.until) return false;
    hold.confirmed = true;
    hold.until = now + STUDIO_COMPLETION_HOLD_MS;
    this.snapshot = this.snapshot?.map((task) => task.id === feedback.taskId
      ? { ...task, completed: true, presentationHeld: true, pending: false, disabled: true,
          completionEventId: feedback.completionEventId, canUndo: false }
      : task) ?? null;
    return true;
  }
  reconcile(tasks: readonly Retro3DTaskBinding[], now: number) {
    for (const [id, hold] of this.holds) {
      const task = tasks.find((row) => row.id === id);
      if (now >= hold.until) this.holds.delete(id);
      else if (!hold.confirmed) {
        if (task?.pending) hold.sawPending = true;
        else if (hold.sawPending && task) this.holds.delete(id);
      }
    }
    if (!this.holds.size) this.snapshot = null;
  }
  rows(tasks: readonly Retro3DTaskBinding[]): Retro3DTaskBinding[] {
    if (!this.snapshot) return [...tasks];
    const live = new Map(tasks.map((task) => [task.id, task]));
    return this.snapshot.map((snapshot) => {
      if (snapshot.completed) return { ...snapshot, disabled: true, canUndo: false };
      return live.get(snapshot.id) ?? { ...snapshot, pending: true, disabled: true };
    });
  }
  clear() { this.holds.clear(); this.snapshot = null; }
}

export function unseenStudioCompletion(
  feedback: StudioCompletionFeedback | null | undefined,
  seenIds: ReadonlySet<string>
) {
  return feedback && !seenIds.has(feedback.id) ? feedback : null;
}

/** Finite easing: the caller stops requesting frames as soon as `done` is true. */
export function studioCompletionTravel(
  from: number,
  to: number,
  elapsedMs: number,
  durationMs: number,
  reducedMotion = false
) {
  const progress = reducedMotion || durationMs <= 0
    ? 1
    : Math.max(0, Math.min(1, elapsedMs / durationMs));
  const eased = 1 - (1 - progress) ** 3;
  return { position: from + (to - from) * eased, done: progress === 1 };
}

export type StudioCompletionState = 'ready' | 'pending' | 'done' | 'disabled';

export function studioCompletionState(task: {
  completed?: boolean;
  pending?: boolean;
  disabled?: boolean;
}): StudioCompletionState {
  if (task.completed) return 'done';
  if (task.pending) return 'pending';
  return task.disabled ? 'disabled' : 'ready';
}
