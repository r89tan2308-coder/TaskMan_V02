import { lazy, type ComponentType } from 'react';
import { useLocale } from '../i18n/appLocale';

export function PageLoading() {
  const { locale } = useLocale();
  return <p className="mx-auto max-w-5xl p-4 tm-label" role="status">
    {locale === 'ru' ? 'Загружаем раздел…' : 'Loading section…'}
  </p>;
}

function PageUnavailable() {
  const { locale } = useLocale();
  return <div className="tm-panel mx-auto max-w-5xl p-4 space-y-3" role="alert">
    <p>{locale === 'ru'
      ? 'Не удалось загрузить раздел. Проверьте подключение и обновите страницу.'
      : 'Could not load this section. Check your connection and reload the page.'}</p>
    <button type="button" className="tm-button tm-button-primary" onClick={() => window.location.reload()}>
      {locale === 'ru' ? 'Обновить страницу' : 'Reload page'}
    </button>
  </div>;
}

// A stale or missing offline chunk must leave the rest of the app navigable.
export function deferredPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  return lazy(async () => {
    try {
      return { default: await load() };
    } catch {
      return { default: PageUnavailable as ComponentType<P> };
    }
  });
}
