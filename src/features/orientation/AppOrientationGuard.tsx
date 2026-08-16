import { useEffect, useState } from 'react';
import type { AppLocale } from '../../i18n/appLocale';
import {
  applyAppOrientation,
  isAppOrientationMismatch,
  type AppOrientationMode
} from './orientationPreferences';

const ORIENTATION_GUARD_COPY = {
  ru: {
    portraitTitle: 'Поверните телефон вертикально',
    landscapeTitle: 'Поверните телефон горизонтально',
    description: 'Интерфейс зафиксирован в выбранной ориентации.',
    useAutomatic: 'Разрешить автоповорот'
  },
  en: {
    portraitTitle: 'Rotate your phone upright',
    landscapeTitle: 'Rotate your phone sideways',
    description: 'The interface is fixed to the selected orientation.',
    useAutomatic: 'Allow auto-rotate'
  }
} satisfies Record<AppLocale, Record<string, string>>;


export function AppOrientationGuard({
  mode,
  locale,
  onUseAutomatic
}: {
  mode: AppOrientationMode;
  locale: AppLocale;
  onUseAutomatic: () => Promise<void>;
}) {
  const [mismatch, setMismatch] = useState(false);

  useEffect(() => {
    const updateMismatch = () => {
      setMismatch(
        isAppOrientationMismatch(mode, window.innerWidth, window.innerHeight)
      );
    };
    const reapplyOrientation = () => {
      if (document.visibilityState === 'visible') {
        void applyAppOrientation(mode);
        updateMismatch();
      }
    };

    document.documentElement.dataset.tmOrientation = mode;
    void applyAppOrientation(mode).finally(updateMismatch);
    window.addEventListener('resize', updateMismatch);
    window.addEventListener('orientationchange', updateMismatch);
    document.addEventListener('visibilitychange', reapplyOrientation);

    return () => {
      window.removeEventListener('resize', updateMismatch);
      window.removeEventListener('orientationchange', updateMismatch);
      document.removeEventListener('visibilitychange', reapplyOrientation);
    };
  }, [mode]);

  if (!mismatch || mode === 'auto') return null;

  const copy = ORIENTATION_GUARD_COPY[locale];
  const title = mode === 'portrait' ? copy.portraitTitle : copy.landscapeTitle;

  return (
    <div
      className="tm-orientation-guard"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tm-orientation-guard-title"
    >
      <div className="tm-orientation-guard-card">
        <div className={`tm-orientation-phone tm-orientation-phone-${mode}`} aria-hidden="true">
          <span />
        </div>
        <h2 id="tm-orientation-guard-title" className="tm-title text-xl font-semibold">
          {title}
        </h2>
        <p className="text-sm text-amber-100/75">{copy.description}</p>
        <button
          type="button"
          className="tm-button tm-button-ghost"
          onClick={() => void onUseAutomatic()}
        >
          {copy.useAutomatic}
        </button>
      </div>
    </div>
  );
}
