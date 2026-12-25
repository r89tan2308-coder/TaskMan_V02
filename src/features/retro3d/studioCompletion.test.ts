import { describe, expect, it } from 'vitest';
import { STUDIO_COMPLETION_HOLD_MS, STUDIO_COMPLETION_MOTION, StudioCompletionPresentation, studioCompletionState, studioCompletionTravel, unseenStudioCompletion } from './studioCompletion';
import { STUDIO_LIQUID } from './studioLiquidAnimation';
import type { Retro3DTaskBinding } from './types';

describe('Studio completion feedback', () => {
  const receipt = { id: 'saved-event-1', taskId: 'task-1', message: 'Сделано: Задача', xpDelta: 15 };

  it('only presents an explicit confirmation, never inventing success from an absent row', () => {
    expect(unseenStudioCompletion(null, new Set())).toBe(null);
    expect(unseenStudioCompletion(undefined, new Set())).toBe(null);
    expect(unseenStudioCompletion(receipt, new Set())).toBe(receipt);
  });

  it('does not replay the same committed event after filtering, rerendering or a mode change', () => {
    expect(unseenStudioCompletion(receipt, new Set([receipt.id]))).toBe(null);
    const next = { ...receipt, id: 'saved-event-2' };
    expect(unseenStudioCompletion(next, new Set([receipt.id]))).toBe(next);
  });
  it('leaves an active task ready until its actual binding reports pending or done', () => {
    expect(studioCompletionState({})).toBe('ready');
    expect(studioCompletionState({ pending: true })).toBe('pending');
    expect(studioCompletionState({ completed: true })).toBe('done');
    expect(studioCompletionState({ disabled: true })).toBe('disabled');
    expect(studioCompletionState({ pending: true, completed: true })).toBe('done');
  });

  it('uses bounded physical travel, with no overshoot beyond the switch housing', () => {
    const { rest, pressed, pressMs } = STUDIO_COMPLETION_MOTION;
    let previous: number = rest;
    for (let elapsed = 0; elapsed <= pressMs; elapsed += 5) {
      const sample = studioCompletionTravel(rest, pressed, elapsed, pressMs);
      expect(sample.position).toBeGreaterThanOrEqual(pressed);
      expect(sample.position).toBeLessThanOrEqual(previous);
      previous = sample.position;
    }
  });

  it('finishes the release and stops requesting frames even after a delayed frame', () => {
    const { rest, pressed, releaseMs } = STUDIO_COMPLETION_MOTION;
    expect(studioCompletionTravel(pressed, rest, releaseMs, releaseMs))
      .toEqual({ position: rest, done: true });
    expect(studioCompletionTravel(pressed, rest, 30_000, releaseMs))
      .toEqual({ position: rest, done: true });
    expect(studioCompletionTravel(pressed, rest, 50, releaseMs).done).toBe(false);
  });

  it('respects reduced motion without leaving a running interpolation', () => {
    expect(studioCompletionTravel(0.27, 0.205, 0, 90, true))
      .toEqual({ position: 0.205, done: true });
  });

  it('clamps negative elapsed values and handles a zero-length transition', () => {
    expect(studioCompletionTravel(0.27, 0.205, -1, 90))
      .toEqual({ position: 0.27, done: false });
    expect(studioCompletionTravel(0.27, 0.205, 0, 0))
      .toEqual({ position: 0.205, done: true });
  });
});

describe('presentation-only completion hold', () => {
  const tasks: Retro3DTaskBinding[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, xp: 5 }));
  const feedback = (taskId = 'a') => ({ id: `bonus-${taskId}`, completionEventId: `event-${taskId}`, taskId, message: 'Saved', xpDelta: 5 });
  it('retains the original row slots during pending removal without inventing success', () => {
    const hold = new StudioCompletionPresentation();
    expect(hold.capture('a', tasks, 100)).toBe(true);
    hold.reconcile(tasks.map((task) => ({ ...task, pending: task.id === 'a' })), 150);
    hold.reconcile(tasks.slice(1), 200);
    const rows = hold.rows(tasks.slice(1));
    expect(rows.map((task) => task.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows[0]).toMatchObject({ pending: true, disabled: true });
    expect(rows[0].completed).not.toBe(true);
    expect(tasks[0]).not.toHaveProperty('completed');
  });
  it('holds through the entire shared liquid duration after confirmed persistence', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    expect(hold.confirm(feedback(), 500)).toBe(true);
    expect(STUDIO_COMPLETION_HOLD_MS).toBeGreaterThan(STUDIO_LIQUID.durationMs);
    hold.reconcile(tasks.slice(1), 500 + STUDIO_LIQUID.durationMs);
    expect(hold.rows(tasks.slice(1))[0]).toMatchObject({ id: 'a', completed: true, presentationHeld: true, disabled: true, canUndo: false, completionEventId: 'event-a' });
    hold.reconcile(tasks.slice(1), 500 + STUDIO_COMPLETION_HOLD_MS);
    expect(hold.rows(tasks.slice(1)).map((task) => task.id)).toEqual(['b', 'c', 'd']);
    expect(hold.nextDeadline).toBe(Infinity);
  });
  it('releases a failed save when its pending flag clears on the live row', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.reconcile(tasks.map((task) => ({ ...task, pending: task.id === 'a' })), 100);
    hold.reconcile(tasks, 200);
    expect(hold.activeCount).toBe(0);
    expect(hold.rows(tasks)).toEqual(tasks);
  });
  it('allows confirmation before reconciling a repeated task whose pending flag just cleared', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.reconcile(tasks.map((task) => ({ ...task, pending: task.id === 'a' })), 100);
    hold.confirm(feedback(), 200);
    hold.reconcile(tasks, 200);
    expect(hold.rows(tasks)[0].completed).toBe(true);
  });
  it('preserves lower rows until the last concurrent confirmed flow finishes', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.confirm(feedback(), 100);
    hold.capture('b', tasks.slice(1), 200);
    hold.confirm(feedback('b'), 500);
    hold.reconcile(tasks.slice(2), 100 + STUDIO_COMPLETION_HOLD_MS);
    expect(hold.rows(tasks.slice(2)).map((task) => task.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(hold.activeCount).toBe(1);
    hold.reconcile(tasks.slice(2), 500 + STUDIO_COMPLETION_HOLD_MS);
    expect(hold.rows(tasks.slice(2)).map((task) => task.id)).toEqual(['c', 'd']);
  });
  it('does not extend a hold on duplicate clicks or metadata-only feedback updates', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.confirm(feedback(), 100);
    const deadline = hold.nextDeadline;
    expect(hold.capture('a', tasks, 800)).toBe(false);
    expect(hold.confirm({ ...feedback(), canUndo: true }, 900)).toBe(false);
    expect(hold.nextDeadline).toBe(deadline);
    expect(hold.confirm(feedback('unknown'), 900)).toBe(false);
  });
  it('expires abandoned pending origins without a permanent visual queue', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.reconcile(tasks.slice(1), 15000);
    expect(hold.activeCount).toBe(0);
    expect(hold.confirm(feedback(), 15001)).toBe(false);
    expect(hold.rows(tasks.slice(1))).toEqual(tasks.slice(1));
  });
  it('clears on view/filter/undo/disabled-effect cancellation with no replay', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.confirm(feedback(), 100);
    hold.clear();
    expect(hold.activeCount).toBe(0);
    expect(hold.rows(tasks.slice(1))).toEqual(tasks.slice(1));
    expect(hold.confirm(feedback(), 200)).toBe(false);
  });
  it('merges live busy states into stable noncompleted lower slots', () => {
    const hold = new StudioCompletionPresentation();
    hold.capture('a', tasks, 0);
    hold.confirm(feedback(), 100);
    const live = tasks.slice(1).map((task) => ({ ...task, disabled: true, pending: task.id === 'b' }));
    expect(hold.rows(live)[1]).toMatchObject({ id: 'b', pending: true, disabled: true });
  });
  it.each([NaN, Infinity, -1])('ignores malformed timestamp %s', (now) => {
    expect(new StudioCompletionPresentation().capture('a', tasks, now)).toBe(false);
  });
  it('never captures a disabled, pending or already completed action', () => {
    for (const state of [{ disabled: true }, { pending: true }, { completed: true }]) {
      expect(new StudioCompletionPresentation().capture('a', [{ ...tasks[0], ...state }], 0)).toBe(false);
    }
  });
});
