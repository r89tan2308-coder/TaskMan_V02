import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';

export const ELEGANT_PROGRESS_RING_ENABLED_META_KEY = 'elegantProgressRingEnabled';
export const DEFAULT_ELEGANT_PROGRESS_RING_ENABLED = true;
export const ELEGANT_SOUNDS_ENABLED_META_KEY = 'elegantSoundsEnabled';
export const DEFAULT_ELEGANT_SOUNDS_ENABLED = true;
export const ELEGANT_INTERFACE_SCALES = [90, 100, 110, 120] as const;
export type ElegantInterfaceScale = (typeof ELEGANT_INTERFACE_SCALES)[number];
export const ELEGANT_INTERFACE_SCALE_META_KEY = 'elegantInterfaceScale';
export const DEFAULT_ELEGANT_INTERFACE_SCALE: ElegantInterfaceScale = 120;

export const normalizeElegantProgressRingEnabled = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : DEFAULT_ELEGANT_PROGRESS_RING_ENABLED;

export const normalizeElegantSoundsEnabled = (value: unknown): boolean =>
  typeof value === 'boolean' ? value : DEFAULT_ELEGANT_SOUNDS_ENABLED;

export const isElegantInterfaceScale = (value: unknown): value is ElegantInterfaceScale =>
  value === 90 || value === 100 || value === 110 || value === 120;

export const normalizeElegantInterfaceScale = (value: unknown): ElegantInterfaceScale =>
  isElegantInterfaceScale(value) ? value : DEFAULT_ELEGANT_INTERFACE_SCALE;

export const getElegantProgressRingEnabled = async (): Promise<boolean> =>
  normalizeElegantProgressRingEnabled(
    await getAppMetaValue<unknown>(ELEGANT_PROGRESS_RING_ENABLED_META_KEY)
  );

export const setElegantProgressRingEnabled = async (enabled: boolean): Promise<void> => {
  await setAppMetaValue(ELEGANT_PROGRESS_RING_ENABLED_META_KEY, enabled);
};

export const getElegantSoundsEnabled = async (): Promise<boolean> =>
  normalizeElegantSoundsEnabled(
    await getAppMetaValue<unknown>(ELEGANT_SOUNDS_ENABLED_META_KEY)
  );

export const setElegantSoundsEnabled = async (enabled: boolean): Promise<void> => {
  await setAppMetaValue(ELEGANT_SOUNDS_ENABLED_META_KEY, enabled);
};

export const getElegantInterfaceScale = async (): Promise<ElegantInterfaceScale> =>
  normalizeElegantInterfaceScale(
    await getAppMetaValue<unknown>(ELEGANT_INTERFACE_SCALE_META_KEY)
  );

export const setElegantInterfaceScale = async (scale: ElegantInterfaceScale): Promise<void> => {
  await setAppMetaValue(ELEGANT_INTERFACE_SCALE_META_KEY, scale);
};
