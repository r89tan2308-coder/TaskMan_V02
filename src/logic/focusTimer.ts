import type { Task } from '../entities/task/types';

export const focusMinutes = [5, 15, 25, 50] as const;
type FocusMinutes = typeof focusMinutes[number];

export interface FocusSession {
  taskId: string;
  createdAt: string;
  minutes: FocusMinutes;
  remainingMs: number;
  endsAt: number | null;
}

export function newSession(task: Pick<Task, 'id' | 'createdAt'>, minutes: FocusMinutes = 25): FocusSession {
  return { taskId: task.id, createdAt: task.createdAt, minutes, remainingMs: minutes * 60000, endsAt: null };
}

// A sleeping tab may miss many ticks. Always measure against the same deadline.
export function timeLeft(session: FocusSession, now: number) {
  if (session.endsAt === null) return session.remainingMs;
  return Math.min(session.remainingMs, Math.max(0, session.endsAt - now));
}

export function toggleTimer(session: FocusSession, now: number): FocusSession {
  const left = timeLeft(session, now);
  if (!left) return { ...session, remainingMs: session.minutes * 60000, endsAt: now + session.minutes * 60000 };
  return session.endsAt === null
    ? { ...session, endsAt: now + left }
    : { ...session, remainingMs: left, endsAt: null };
}

export function clockText(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function parseFocusSession(raw: string | null): FocusSession | null {
  if (!raw) return null;
  try {
    const item = JSON.parse(raw);
    if (!item || typeof item.taskId !== 'string' || !item.taskId || typeof item.createdAt !== 'string' ||
        !focusMinutes.includes(item.minutes) || !Number.isSafeInteger(item.remainingMs) ||
        item.remainingMs <= 0 || item.remainingMs > item.minutes * 60000 ||
        (item.endsAt !== null && (!Number.isSafeInteger(item.endsAt) || item.endsAt <= 0))) return null;
    return item;
  } catch {
    return null;
  }
}
