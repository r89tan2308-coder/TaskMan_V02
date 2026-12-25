import { useState, type ReactNode } from 'react';
import { useLocale } from '../i18n/appLocale';

const batchSize = 50;

// Render only the requested cards. Counts, search and reorder still use the full list.
export function TaskListBatch<T>({ items, children }: {
  items: readonly T[];
  children: (item: T) => ReactNode;
}) {
  const { locale } = useLocale();
  const [limit, setLimit] = useState(batchSize);
  const more = Math.min(batchSize, items.length - limit);
  return <>
    {items.slice(0, limit).map(children)}
    {more > 0 && (
      <button type="button" className="tm-button tm-button-ghost col-span-full"
        onClick={() => setLimit(value => value + batchSize)}>
        {locale === 'ru' ? `Показать ещё ${more} · ${limit} из ${items.length}`
          : `Show ${more} more · ${limit} of ${items.length}`}
      </button>
    )}
  </>;
}
