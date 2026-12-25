import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';

export const STUDIO_TOUCH_DRAG_META_KEY = 'studioTouchDragEnabled';
export const STUDIO_DEVICE_TILT_META_KEY = 'studioDeviceTiltEnabled';
export interface StudioViewPreferences { touchDragEnabled: boolean; deviceTiltEnabled: boolean }
export const DEFAULT_STUDIO_VIEW_PREFERENCES: Readonly<StudioViewPreferences> = Object.freeze({
  touchDragEnabled: false, deviceTiltEnabled: false
});
export const normalizeStudioViewPreference = (value: unknown): boolean => typeof value === 'boolean' ? value : false;

export async function getStudioViewPreferences(): Promise<StudioViewPreferences> {
  const [touch, tilt] = await Promise.all([
    getAppMetaValue<unknown>(STUDIO_TOUCH_DRAG_META_KEY),
    getAppMetaValue<unknown>(STUDIO_DEVICE_TILT_META_KEY)
  ]);
  return { touchDragEnabled: normalizeStudioViewPreference(touch), deviceTiltEnabled: normalizeStudioViewPreference(tilt) };
}
export const setStudioTouchDragEnabled = (value: boolean): Promise<void> => setAppMetaValue(STUDIO_TOUCH_DRAG_META_KEY, value);
export const setStudioDeviceTiltEnabled = (value: boolean): Promise<void> => setAppMetaValue(STUDIO_DEVICE_TILT_META_KEY, value);
