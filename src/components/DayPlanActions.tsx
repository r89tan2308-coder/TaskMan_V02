import { useEffect, useRef, useState } from 'react';
import type { Task } from '../entities/task/types';
import type { LedgerEvent } from '../entities/ledger/types';
import { useLocale } from '../i18n/appLocale';
import { buildDayPlan, type PlanScope } from '../logic/dayPlan';
import { TaskDetailsDialog } from './TaskDetailsDialog';
import './DayPlanActions.css';

const PLAN_SCOPES: PlanScope[] = ['today', 'undated', 'tomorrow'];
const COPY = {
  ru: {
    chooseList: 'Задачи для копирования',
    scopes: { today: 'Сегодня', undated: 'Все без даты', tomorrow: 'Завтра' },
    copy: 'Скопировать',
    copied: (count: number) => {
      if (!count) return 'Скопирован пустой список';
      const form = new Intl.PluralRules('ru').select(count);
      if (form === 'one') return `Скопирована ${count} задача`;
      if (form === 'few') return `Скопированы ${count} задачи`;
      return `Скопировано ${count} задач`;
    },
    manual: 'Скопируйте выделенный текст вручную.',
    openVideo: 'Открыть видео', close: 'Закрыть',
    videoError: 'Не удалось воспроизвести файл. Попробуйте видео в формате MP4 (H.264) или WebM.'
  },
  en: {
    chooseList: 'Tasks to copy',
    scopes: { today: 'Today', undated: 'All undated', tomorrow: 'Tomorrow' },
    copy: 'Copy list',
    copied: (count: number) => count ? `Copied ${count} ${count === 1 ? 'task' : 'tasks'}` : 'Empty list copied',
    manual: 'Copy the selected text manually.',
    openVideo: 'Open video', close: 'Close',
    videoError: 'This file could not be played. Try an MP4 (H.264) or WebM video.'
  }
};

function LocalVideoPlayer({ file }: { file: File }) {
  const { locale } = useLocale();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const url = URL.createObjectURL(file);
    video.src = url;
    return () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  return <>
    <video ref={videoRef} className="tm-day-plan-video" controls playsInline autoPlay tabIndex={0}
      aria-label={file.name} onError={() => setFailed(true)} />
    {failed && <p role="alert" className="mt-2">{COPY[locale].videoError}</p>}
  </>;
}

export function DayPlanActions({ tasks, events, disabled, themeClassName }: {
  tasks: Task[];
  events: LedgerEvent[];
  disabled: boolean;
  themeClassName: string;
}) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const [scope, setScope] = useState<PlanScope>('today');
  const [copying, setCopying] = useState(false);
  const [copiedCount, setCopiedCount] = useState<number | null>(null);
  const [manualText, setManualText] = useState('');
  const [video, setVideo] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const manualInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (manualText) {
      manualInput.current?.focus();
      manualInput.current?.select();
    }
  }, [manualText]);

  async function copyPlan() {
    const { text, count } = buildDayPlan(tasks, events, scope, locale);
    setCopiedCount(null);
    setManualText('');
    setCopying(true);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCount(count);
    } catch {
      setManualText(text);
    } finally {
      setCopying(false);
    }
  }

  return <div className="tm-day-plan-actions">
    <div className="tm-day-plan-options" role="group" aria-label={copy.chooseList}>
      {PLAN_SCOPES.map(option => (
        <button type="button" key={option} disabled={copying} aria-pressed={scope === option}
          className={`tm-button tm-button-sm ${scope === option ? 'tm-button-gold' : 'tm-button-ghost'}`}
          onClick={() => {
            setScope(option);
            setCopiedCount(null);
            setManualText('');
          }}>
          {copy.scopes[option]}
        </button>
      ))}
    </div>
    <button type="button" className="tm-button tm-button-primary tm-button-sm" disabled={disabled || copying}
      onClick={copyPlan}>{copy.copy}</button>
    <button type="button" className="tm-button tm-button-ghost tm-button-sm"
      onClick={() => fileInput.current?.click()}>{copy.openVideo}</button>
    <input ref={fileInput} type="file" hidden accept="video/*,.mp4,.m4v,.webm,.mov" aria-label={copy.openVideo}
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) setVideo(file);
      }} />
    <span role="status" className="text-sm">{copiedCount !== null && copy.copied(copiedCount)}</span>
    {manualText && <label className="grid w-full gap-1 text-sm">
      {copy.manual}
      <textarea className="tm-input" rows={5} readOnly ref={manualInput} value={manualText}
        onFocus={event => event.currentTarget.select()} />
    </label>}
    {video && <TaskDetailsDialog title={video.name} closeLabel={copy.close}
      themeClassName={themeClassName} onClose={() => setVideo(null)}>
      <LocalVideoPlayer file={video} />
    </TaskDetailsDialog>}
  </div>;
}
