import { useEffect, useState } from 'react';
import { showAppConfirm } from '../components/AppDialog';
import type { Task } from '../entities/task/types';
import { useLocale } from '../i18n/appLocale';
import { newSession, parseFocusSession, timeLeft, type FocusSession } from '../logic/focusTimer';
import type { TaskStatus } from '../logic/taskStatus';

// Keep independent timers in different tabs. No task text is stored here.
const key = 'taskman.focus.v1';
function readSession() {
  try { return parseFocusSession(sessionStorage.getItem(key)); }
  catch { return null; }
}

export function useTaskFocus(tasks: Task[], statuses: Record<string, TaskStatus>, loaded: boolean) {
  const { locale } = useLocale();
  const [session, setSession] = useState(readSession);
  const [expanded, setExpanded] = useState(false);
  const task = session && tasks.find(item => item.id === session.taskId && item.createdAt === session.createdAt &&
    !item.archived && (statuses[item.id] === 'pending' || statuses[item.id] === 'overdue'));

  const update = (value: FocusSession | null) => {
    setSession(value);
    if (!value) setExpanded(false);
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch { /* Private browsing can disable storage. The timer still runs in memory. */ }
  };
  useEffect(() => {
    if (loaded && session && !task) update(null);
  }, [loaded, session, task]);

  const open = async (next: Task) => {
    if (next.id !== task?.id) {
      if (session && timeLeft(session, Date.now()) > 0 &&
          (session.endsAt !== null || session.remainingMs !== session.minutes * 60000)) {
        const ok = await showAppConfirm(locale === 'ru'
          ? { message: 'Сбросить таймер и перейти к другой задаче?', confirmLabel: 'Перейти' }
          : { message: 'Reset the timer and switch to another task?', confirmLabel: 'Switch' });
        if (!ok) return;
      }
      update(newSession(next));
    }
    setExpanded(true);
  };
  return { task, session, expanded, open, update, collapse: () => setExpanded(false) };
}

export function useTimeLeft(session: FocusSession) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const left = timeLeft(session, time);
      if (!document.hidden && session.endsAt !== null && left > 0) {
        timer = window.setTimeout(sync, left % 1000 || 1000);
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [session]);
  return timeLeft(session, now);
}
