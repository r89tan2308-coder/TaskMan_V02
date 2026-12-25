import { afterEach, describe, expect, it, vi } from 'vitest';
import { startClock } from './useCurrentTime';

afterEach(() => vi.useRealTimers());

describe('current time refresh', () => {
  it('refreshes at midnight and resynchronizes after a suspended tab resumes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-07T23:59:59.500Z'));
    const focus = new EventTarget();
    const visibility = new EventTarget();
    const tick = vi.fn();
    const stop = startClock(tick, focus, visibility);
    vi.advanceTimersByTime(501);
    expect(tick).toHaveBeenLastCalledWith(Date.parse('2026-09-08T00:00:00.001Z'));
    vi.setSystemTime(new Date('2026-09-09T08:00:00Z'));
    visibility.dispatchEvent(new Event('visibilitychange'));
    expect(tick).toHaveBeenLastCalledWith(Date.parse('2026-09-09T08:00:00Z'));
    stop();
  });

  it('cleans up timers and listeners when the page unmounts', () => {
    vi.useFakeTimers();
    const focus = new EventTarget();
    const visibility = new EventTarget();
    const tick = vi.fn();
    const stop = startClock(tick, focus, visibility);
    focus.dispatchEvent(new Event('focus'));
    expect(tick).toHaveBeenCalledTimes(2);
    stop();
    focus.dispatchEvent(new Event('focus'));
    visibility.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(120_000);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
