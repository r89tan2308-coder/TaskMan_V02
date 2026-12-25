import { useEffect, useState, useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import type { BackupState, SnapshotSummary } from '../entities/app/localBackup';
import { useLocale, type AppLocale } from '../i18n/appLocale';
import {
  exportReminder, getSnapshotWarning, readBackupState, removeLocalSnapshot, restoreWithSnapshot,
  saveLocalSnapshot, SNAPSHOT_INTERVAL_MINUTES, SNAPSHOT_LIMIT, subscribeSnapshotWarning
} from '../services/localSnapshots';
import { showAppAlert, showAppConfirm } from './AppDialog';

const COPY = {
  ru: {
    last: 'Последний экспорт резервной копии',
    never: 'Резервная копия ещё не выгружалась. Скачайте её на случай потери данных браузера.',
    restored: 'После восстановления данных рекомендуется скачать новую копию.',
    overdue: 'Прошла неделя или больше. Рекомендуется скачать свежую копию.',
    recent: '',
    readFailed: 'Не удалось получить сведения о локальных копиях.',
    autoFailed: 'Не удалось сохранить автоматический снимок. Проверьте свободное место и скачайте резервную копию.',
    title: 'Локальные снимки',
    description: `После изменений сохраняем до ${SNAPSHOT_LIMIT} снимков в этом браузере. Автоматически — не чаще раза в ${SNAPSHOT_INTERVAL_MINUTES} минут и перед восстановлением. При очистке данных сайта снимки тоже удалятся.`,
    create: 'Создать снимок',
    saved: 'Снимок сохранён.',
    empty: 'Пока нет данных для снимка.',
    unchanged: 'Последний снимок уже содержит эти данные.',
    deleted: 'Снимок удалён.',
    source: { auto: 'Автоматический', manual: 'Вручную', restore: 'До восстановления' },
    counts: (item: SnapshotSummary) =>
      `Задач ${item.tasks} · Проектов ${item.projects} · Заметок ${item.notes} · Событий ${item.events}`,
    restore: 'Восстановить снимок',
    remove: 'Удалить снимок',
    confirmRestore: (date: string) =>
      `Восстановить снимок от ${date}? Текущие данные и настройки будут заменены. Перед заменой сохраним их локальный снимок.`,
    confirmRemove: (date: string) => `Удалить снимок от ${date}? Текущие данные останутся без изменений.`,
    failed: 'Не удалось изменить локальные снимки. Проверьте свободное место и повторите попытку.',
    restoreFailed: 'Данные не заменены. Проверьте доступность снимка и свободное место в браузере.'
  },
  en: {
    last: 'Last full backup export',
    never: 'No backup exported yet. Download one in case you lose browser data.',
    restored: 'Download a new backup after restoring your data.',
    overdue: 'It has been at least a week. Download a fresh backup.',
    recent: '',
    readFailed: 'Could not load local backup details.',
    autoFailed: 'Could not save an automatic snapshot. Check available space and download a backup.',
    title: 'Local snapshots',
    description: `We keep up to ${SNAPSHOT_LIMIT} snapshots in this browser. Snapshots are taken after changes at most once every ${SNAPSHOT_INTERVAL_MINUTES} minutes and before a restore. Clearing site data removes these snapshots too.`,
    create: 'Create snapshot',
    saved: 'Snapshot saved.',
    empty: 'No data to save yet.',
    unchanged: 'The latest snapshot already contains this data.',
    deleted: 'Snapshot deleted.',
    source: { auto: 'Automatic', manual: 'Manual', restore: 'Before restore' },
    counts: (item: SnapshotSummary) =>
      `Tasks ${item.tasks} · Projects ${item.projects} · Notes ${item.notes} · Events ${item.events}`,
    restore: 'Restore snapshot',
    remove: 'Delete snapshot',
    confirmRestore: (date: string) =>
      `Restore the snapshot from ${date}? This replaces your data and settings. We will save a local snapshot of the current data first.`,
    confirmRemove: (date: string) => `Delete the snapshot from ${date}? Your current data will stay unchanged.`,
    failed: 'Could not update local snapshots. Check available storage and try again.',
    restoreFailed: 'No data was replaced. Check that the snapshot still exists and the browser has free space.'
  }
};

const localDate = (time: number, locale: AppLocale) =>
  new Date(time).toLocaleString(locale === 'ru' ? 'ru-RU' : 'en-US', { dateStyle: 'medium', timeStyle: 'medium' });

export function useBackupState() {
  const [state, setState] = useState<BackupState | null>();
  useEffect(() => {
    const subscription = liveQuery(readBackupState).subscribe({
      next: setState, error: () => setState(null)
    });
    return () => subscription.unsubscribe();
  }, []);
  return state;
}

export function BackupIndicator({ state }: { state?: BackupState | null }) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const failed = useSyncExternalStore(subscribeSnapshotWarning, getSnapshotWarning);
  if (state === undefined) return null;
  if (state === null) return <p role="alert" className="text-sm">{copy.readFailed}</p>;
  const message = copy[exportReminder(state)];
  return <div className="space-y-1 text-sm" role="status">
    {state.lastExportAt && <p>{copy.last} · <time dateTime={new Date(state.lastExportAt).toISOString()}>
      {localDate(state.lastExportAt, locale)}
    </time></p>}
    {message && <p className="text-amber-200">{message}</p>}
    {failed && <p role="alert" className="text-red-300">{copy.autoFailed}</p>}
  </div>;
}

export function LocalSnapshots({ state, disabled, setBusy }: {
  state: BackupState;
  disabled: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { locale } = useLocale();
  const copy = COPY[locale];
  const [message, setMessage] = useState<'saved' | 'empty' | 'unchanged' | 'deleted'>();

  const perform = async (action: 'create' | 'restore' | 'remove', item?: SnapshotSummary) => {
    if (disabled) return;
    setBusy(true);
    setMessage(undefined);
    try {
      if (action === 'create') {
        const result = await saveLocalSnapshot('manual');
        if (result.kind !== 'deferred') setMessage(result.kind);
        return;
      }
      if (!item) return;
      const date = localDate(item.createdAt, locale);
      if (!await showAppConfirm({
        message: action === 'restore' ? copy.confirmRestore(date) : copy.confirmRemove(date),
        confirmLabel: copy[action], tone: 'danger'
      })) return;
      if (action === 'restore') {
        await restoreWithSnapshot({ id: item.id });
        window.location.reload();
      } else {
        await removeLocalSnapshot(item.id);
        setMessage('deleted');
      }
    } catch {
      await showAppAlert(action === 'restore' ? copy.restoreFailed : copy.failed);
    } finally {
      setBusy(false);
    }
  };

  return <section aria-label={copy.title} className="tm-transfer-section tm-transfer-section-separated">
    <div className="tm-transfer-action-row">
      <div className="tm-transfer-action-copy">
        <h3 className="text-sm font-semibold tm-title">{copy.title}</h3>
        <p className="text-xs text-amber-200/70">{copy.description}</p>
      </div>
      <div className="tm-transfer-actions">
        <button type="button" className="tm-button tm-button-primary" disabled={disabled}
          onClick={() => void perform('create')}>{copy.create}</button>
      </div>
    </div>
    {message && <p className="text-sm" role="status">{copy[message]}</p>}
    {state.snapshots.map(item => (
      <article className="tm-transfer-action-row" key={item.id}>
        <div className="tm-transfer-action-copy">
          <p className="text-sm text-amber-100">
            {copy.source[item.source]} · <time dateTime={new Date(item.createdAt).toISOString()}>
              {localDate(item.createdAt, locale)}
            </time>
          </p>
          <p className="text-xs text-amber-200/70">{copy.counts(item)}</p>
        </div>
        <div className="tm-transfer-actions flex flex-wrap gap-2">
          <button type="button" className="tm-button tm-button-steel tm-button-sm" disabled={disabled}
            onClick={() => void perform('restore', item)}>{copy.restore}</button>
          <button type="button" className="tm-button tm-button-ghost tm-button-sm" disabled={disabled}
            onClick={() => void perform('remove', item)}>{copy.remove}</button>
        </div>
      </article>
    ))}
  </section>;
}
