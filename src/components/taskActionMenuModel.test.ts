import { describe, expect, it, vi } from 'vitest';
import { canStudioTaskMenuSkip, fitTaskActionMenu, runTaskMenuAction, taskMenuItems, type TaskMenuHandlers } from './taskActionMenuModel';

const copy = { details: 'Details', plan: 'Move', logAtDate: 'Log date', calendarAction: 'Calendar',
  edit: 'Edit', moveUp: 'Move up', moveDown: 'Move down', skip: 'Skip', delete: 'Delete', deleting: 'Deleting' };

describe('shared task menu', () => {
  it('never offers skip on completed history even when the same recurring task is active today', () => {
    expect(canStudioTaskMenuSkip('recurring', true, [{ id: 'recurring' }])).toBe(false);
    expect(canStudioTaskMenuSkip('recurring', false, [{ id: 'recurring' }])).toBe(true);
    expect(canStudioTaskMenuSkip('next', false, [{ id: 'recurring' }])).toBe(false);
  });
  it('retains the native active-today order', () => {
    expect(taskMenuItems({ ...copy, focus: 'Focus' }, { busy: false, deleting: false, showPenaltyAction: true }).map((item) => item.id))
      .toEqual(['details', 'focus', 'plan', 'log-date', 'calendar', 'edit', 'skip', 'delete']);
  });
  it('omits the penalty action outside active today without moving other actions', () => {
    expect(taskMenuItems(copy, { busy: false, deleting: false, showPenaltyAction: false }).map((item) => item.id))
      .toEqual(['details', 'plan', 'log-date', 'calendar', 'edit', 'delete']);
  });
  it('offers only valid moves at the edges of an ordered list', () => {
    const options = { busy: false, deleting: false, showPenaltyAction: false };
    const moves = (moveTargets: { up?: string; down?: string }) =>
      taskMenuItems(copy, { ...options, moveTargets })
        .filter(item => item.id === 'up' || item.id === 'down')
        .map(item => [item.label, item.disabled]);
    expect(moves({ down: 'b' })).toEqual([['Move up', true], ['Move down', false]]);
    expect(moves({ up: 'a', down: 'c' })).toEqual([['Move up', false], ['Move down', false]]);
    expect(moves({ up: 'b' })).toEqual([['Move up', false], ['Move down', true]]);
  });
  it('disables every action while busy and keeps destructive labels/tone', () => {
    const items = taskMenuItems(copy, { busy: true, deleting: true, showPenaltyAction: true, moveTargets: { up: 'a', down: 'c' } });
    expect(items.every((item) => item.disabled)).toBe(true);
    expect(items.filter((item) => item.danger).map((item) => item.id)).toEqual(['skip', 'delete']);
    expect(items.at(-1)?.label).toBe('Deleting');
  });
  it('dispatches exactly once to the supplied existing handler with the original task', () => {
    const handlers: TaskMenuHandlers<{ id: string }> = {
      details: vi.fn(), focus: vi.fn(), plan: vi.fn(), 'log-date': vi.fn(), calendar: vi.fn(),
      edit: vi.fn(), up: vi.fn(), down: vi.fn(), skip: vi.fn(), delete: vi.fn()
    };
    const task = { id: 'test-task' };
    runTaskMenuAction('plan', task, handlers);
    expect(handlers.plan).toHaveBeenCalledExactlyOnceWith(task);
    expect(handlers.edit).not.toHaveBeenCalled();
    expect(handlers.skip).not.toHaveBeenCalled();
    expect(handlers.delete).not.toHaveBeenCalled();
  });
});

describe('task menu viewport fitting', () => {
  const viewport = { left: 0, top: 0, width: 320, height: 568 };
  it('fits a narrow bottom-right pointer anchor above the pointer', () => {
    const fitted = fitTaskActionMenu({ left: 315, right: 315, top: 556, bottom: 556 }, viewport, 340);
    expect(fitted).toEqual({ left: 84, top: 210, width: 220, maxHeight: 536 });
  });
  it('clamps far-outside coordinates and tall content into a short viewport', () => {
    const fitted = fitTaskActionMenu({ left: -100, right: -100, top: 9999, bottom: 9999 },
      { left: 0, top: 0, width: 280, height: 180 }, 600);
    expect(fitted).toEqual({ left: 16, top: 16, width: 220, maxHeight: 148 });
  });
  it('uses visual viewport offsets when zoomed or when the keyboard is visible', () => {
    const fitted = fitTaskActionMenu({ left: 380, right: 380, top: 430, bottom: 430 },
      { left: 100, top: 200, width: 300, height: 250 }, 310);
    expect(fitted).toEqual({ left: 160, top: 216, width: 220, maxHeight: 218 });
  });
  it('produces finite bounded values for invalid input', () => {
    const fitted = fitTaskActionMenu({ left: NaN, right: NaN, top: Infinity, bottom: Infinity },
      { left: NaN, top: NaN, width: NaN, height: NaN }, NaN);
    expect(Object.values(fitted).every(Number.isFinite)).toBe(true);
    expect(fitted.left).toBeGreaterThanOrEqual(0);
    expect(fitted.top).toBeGreaterThanOrEqual(0);
    expect(fitted.width).toBeGreaterThan(0);
    expect(fitted.maxHeight).toBeGreaterThan(0);
  });
});
