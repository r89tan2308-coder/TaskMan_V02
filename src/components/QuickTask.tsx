import { useRef, useState, type FormEvent } from 'react';
import type { TaskBucket } from '../entities/task/types';
import { emitElegantSound } from '../features/elegant/elegantSoundEvents';
import { useLocale } from '../i18n/appLocale';
import { createTaskWithUndo, type TaskUndo } from '../services/tasksService';

export function QuickTask({ bucket, label, firstRun, onSaved }: {
  bucket: TaskBucket;
  label: string;
  firstRun?: boolean;
  onSaved: (undo?: TaskUndo) => Promise<void>;
}) {
  const { locale } = useLocale();
  const ru = locale === 'ru';
  const add = ru ? 'Добавить' : 'Add';
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const title = value.trim();
    if (!title || busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage('');
    try {
      const result = await createTaskWithUndo({ title, bucket, periodicity: 'one-time', rarity: 'common' });
      setValue('');
      if (result.created) emitElegantSound({ type: 'confirm' });
      else setMessage(ru ? 'Эта задача уже добавлена.' : 'This task was already added.');
      await onSaved(result.undo);
      input.current?.focus({ preventScroll: true });
    } catch {
      setMessage(ru ? 'Не удалось добавить задачу. Попробуйте ещё раз.' : 'Could not add the task. Try again.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return <form onSubmit={submit} className={firstRun ? 'min-w-0 max-w-2xl' : 'min-w-0'} aria-busy={saving}>
    <div className="tm-quick-task">
      <input ref={input} className="tm-input" maxLength={120} value={value} readOnly={saving}
        aria-label={ru ? 'Быстрая задача' : 'Quick task'} autoComplete="off" enterKeyHint="done"
        placeholder={firstRun
          ? (ru ? 'Полить цветы' : 'Water the plants')
          : (ru ? `Задача · ${label}` : `Task · ${label}`)}
        onChange={event => { setValue(event.target.value); setMessage(''); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }} />
      <button type="submit" className="tm-button tm-button-ghost" disabled={saving || !value.trim()}
        aria-label={add} title={add}>
        {saving ? '…' : <>
          <span>{add}</span>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M3 10h14M10 3v14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </>}
      </button>
    </div>
    {message && <p className="tm-label mt-1" role="status">{message}</p>}
  </form>;
}
