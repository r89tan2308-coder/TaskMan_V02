import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';

export const APP_ORIENTATION_META_KEY = 'appOrientationMode';

export const APP_ORIENTATION_MODES = ['auto', 'portrait', 'landscape'] as const;

export type AppOrientationMode = (typeof APP_ORIENTATION_MODES)[number];

export const DEFAULT_APP_ORIENTATION_MODE: AppOrientationMode = 'auto';

export const isAppOrientationMode = (value: unknown): value is AppOrientationMode =>
  APP_ORIENTATION_MODES.some((mode) => mode === value);

export const getAppOrientationMode = async (): Promise<AppOrientationMode> => {
  const stored = await getAppMetaValue<unknown>(APP_ORIENTATION_META_KEY);
  return isAppOrientationMode(stored) ? stored : DEFAULT_APP_ORIENTATION_MODE;
};

export const setAppOrientationMode = (mode: AppOrientationMode): Promise<void> =>
  setAppMetaValue(APP_ORIENTATION_META_KEY, mode);

type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: 'portrait' | 'landscape') => Promise<void>;
  unlock?: () => void;
};

const getScreenOrientation = (): ScreenOrientationWithLock | undefined =>
  typeof window === 'undefined'
    ? undefined
    : (window.screen.orientation as ScreenOrientationWithLock | undefined);

export const applyAppOrientation = async (mode: AppOrientationMode): Promise<boolean> => {
  const orientation = getScreenOrientation();

  if (mode === 'auto') {
    try {
      orientation?.unlock?.();
    } catch {
      // The document may be inactive while the preference is restored.
    }
    return true;
  }

  if (!orientation?.lock) return false;

  try {
    await orientation.lock(mode);
    return true;
  } catch {
    // Some browsers expose lock() but only permit it in fullscreen or installed apps.
    return false;
  }
};

export const isAppOrientationMismatch = (
  mode: AppOrientationMode,
  viewportWidth: number,
  viewportHeight: number
): boolean => {
  if (mode === 'auto' || viewportWidth === viewportHeight) return false;
  const isPortrait = viewportHeight > viewportWidth;
  return mode === 'portrait' ? !isPortrait : isPortrait;
};
