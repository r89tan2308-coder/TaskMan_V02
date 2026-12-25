import { describe, expect, it } from 'vitest';
import { clockText, newSession, parseFocusSession, timeLeft, toggleTimer } from './focusTimer';

const task = { id: 'example', createdAt: '2026-01-01T00:00:00Z' };

describe('focus timer', () => {
  it('uses the absolute deadline, including time spent away from the tab', () => {
    const running = toggleTimer(newSession(task), 1000);
    expect(clockText(timeLeft(running, 1000))).toBe('25:00');
    expect(clockText(timeLeft(running, 1001))).toBe('25:00');
    expect(clockText(timeLeft(running, 521000))).toBe('16:20');
    expect(clockText(timeLeft(running, 5000000))).toBe('00:00');
  });

  it('resumes a stored pause, preserving partial seconds and ignoring clock rollback', () => {
    const running = toggleTimer(newSession(task, 5), 1000);
    const paused = toggleTimer(running, 30550);
    const restored = parseFocusSession(JSON.stringify(paused))!;
    expect(timeLeft(restored, 999999)).toBe(270450);
    const resumed = toggleTimer(restored, 1000000);
    expect(timeLeft(resumed, 999000)).toBe(270450);
    expect(timeLeft(resumed, 1270449)).toBe(1);
    expect(timeLeft(resumed, 1270450)).toBe(0);
    expect(timeLeft(toggleTimer(resumed, 1500000), 1500000)).toBe(300000);
  });

  it('rejects incomplete, corrupt and out-of-range session data', () => {
    for (const input of [null, '{', '[]', JSON.stringify({ ...newSession(task), minutes: -5 }),
      JSON.stringify({ ...newSession(task), remainingMs: 0 }), JSON.stringify({ ...newSession(task), endsAt: 'soon' })]) {
      expect(parseFocusSession(input)).toBeNull();
    }
  });
});
