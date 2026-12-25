import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Task } from '../entities/task/types';
import { useTimeLeft } from '../hooks/useTaskFocus';
import { useLocale } from '../i18n/appLocale';
import { clockText, focusMinutes, newSession, toggleTimer, type FocusSession } from '../logic/focusTimer';
import { useModalFocus } from './useModalFocus';
import { useTaskEditorViewport } from './useTaskEditorViewport';
import './TaskFocus.css';

const copy = {
  ru: {
    title: 'Режим фокуса', reopen: 'Вернуться к задаче', collapse: 'Свернуть', end: 'Выйти из фокуса',
    timer: 'Осталось времени', duration: 'Длительность', unit: 'мин', reset: 'Сбросить', start: 'Начать',
    pause: 'Пауза', resume: 'Продолжить', again: 'Ещё раз', done: 'Завершить задачу',
    elapsed: 'Время вышло. Можно начать ещё один интервал или завершить задачу.'
  },
  en: {
    title: 'Focus mode', reopen: 'Return to task', collapse: 'Minimize', end: 'Exit focus',
    timer: 'Time remaining', duration: 'Duration', unit: 'min', reset: 'Reset', start: 'Start',
    pause: 'Pause', resume: 'Resume', again: 'Start again', done: 'Complete task',
    elapsed: 'Time is up. Start another interval or complete the task.'
  }
};

export function TaskFocus({ task, session, expanded, studio, busy, onChange, onExpand, onCollapse, onDone, children }: {
  task: Task;
  session: FocusSession;
  expanded: boolean;
  studio: boolean;
  busy: boolean;
  onChange: (value: FocusSession | null) => void;
  onExpand: () => void;
  onCollapse: () => void;
  onDone: () => void;
  children: ReactNode;
}) {
  const { locale } = useLocale();
  const labels = copy[locale];
  const dialog = useRef<HTMLElement>(null);
  const overlay = useTaskEditorViewport(expanded);
  useModalFocus(dialog, expanded, onCollapse);
  const left = useTimeLeft(session);
  const total = session.minutes * 60_000;
  const running = session.endsAt !== null && left > 0;
  const clock = clockText(left);

  if (!expanded) {
    const reopen = <button type="button" onClick={onExpand} title={labels.reopen}
      className={`tm-focus-resume ${studio ? 'tm-focus-floating' : ''}`}>
      <span>{labels.title} · {task.title}</span>
      <strong>{clock}</strong>
    </button>;
    return studio ? createPortal(reopen, document.body) : reopen;
  }

  return createPortal(
    <div className="tm-focus-overlay" ref={overlay}>
      <section ref={dialog} className="tm-focus-sheet" tabIndex={-1}
        role="dialog" aria-modal="true" aria-labelledby="tm-focus-label">
        <header>
          <span id="tm-focus-label">{labels.title}</span>
          <button type="button" onClick={onCollapse}>{labels.collapse}</button>
        </header>
        <div className="tm-editor-body tm-focus-content">
          <h2>{task.title}</h2>
          <div className="tm-focus-clock" role="timer" aria-label={labels.timer}>
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="56" />
              <circle cx="60" cy="60" r="56" pathLength="100" strokeDasharray="100"
                strokeDashoffset={100 * (1 - left / total)} transform="rotate(-90 60 60)" />
            </svg>
            <strong>{clock}</strong>
          </div>
          {left === 0 && <p role="status">{labels.elapsed}</p>}
          <div role="group" className="tm-focus-presets" aria-label={labels.duration}>
            {focusMinutes.map(minutes => <button type="button" key={minutes}
              aria-pressed={minutes === session.minutes} disabled={running}
              onClick={() => onChange(newSession(task, minutes))}>{minutes} {labels.unit}</button>)}
          </div>
          <div className="tm-focus-controls">
            <button type="button" data-modal-initial-focus className="tm-focus-start"
              onClick={() => onChange(toggleTimer(session, Date.now()))}>
              {running ? labels.pause : !left ? labels.again : left === total ? labels.start : labels.resume}
            </button>
            <button type="button" disabled={!running && left === total}
              onClick={() => onChange(newSession(task, session.minutes))}>{labels.reset}</button>
          </div>
          {children}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={() => onChange(null)}>{labels.end}</button>
          <button type="button" className="tm-focus-done" disabled={busy} onClick={onDone}>{labels.done}</button>
        </footer>
      </section>
    </div>, document.body
  );
}
