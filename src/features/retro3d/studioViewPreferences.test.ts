import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';
import {
  getStudioViewPreferences, normalizeStudioViewPreference,
  STUDIO_DEVICE_TILT_META_KEY, STUDIO_TOUCH_DRAG_META_KEY,
  setStudioDeviceTiltEnabled, setStudioTouchDragEnabled
} from './studioViewPreferences';

vi.mock('../../db/repositories/appMetaRepo', () => ({ getAppMetaValue: vi.fn(), setAppMetaValue: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); });
describe('Persisted Studio view modes', () => {
  it.each([undefined, null, 'false', 'true', 0, 1, {}, []])('normalizes missing or invalid mode %j to opt-in off', value => {
    expect(normalizeStudioViewPreference(value)).toBe(false);
  });
  it.each([true, false])('restores exactly the stored boolean %s', async enabled => {
    vi.mocked(getAppMetaValue).mockImplementation(async key => key === STUDIO_TOUCH_DRAG_META_KEY ? enabled : !enabled);
    await expect(getStudioViewPreferences()).resolves.toEqual({ touchDragEnabled: enabled, deviceTiltEnabled: !enabled });
  });
  it('writes only the two named appMeta booleans; no permission token or sensor data', async () => {
    await setStudioTouchDragEnabled(true);
    await setStudioDeviceTiltEnabled(false);
    expect(setAppMetaValue).toHaveBeenNthCalledWith(1, 'studioTouchDragEnabled', true);
    expect(setAppMetaValue).toHaveBeenNthCalledWith(2, 'studioDeviceTiltEnabled', false);
    expect(STUDIO_DEVICE_TILT_META_KEY).toBe('studioDeviceTiltEnabled');
  });
  it('propagates storage failures to the controlled store', async () => {
    vi.mocked(setAppMetaValue).mockRejectedValue(new Error('Write failed'));
    await expect(setStudioTouchDragEnabled(true)).rejects.toThrow('Write failed');
    await expect(setStudioDeviceTiltEnabled(true)).rejects.toThrow('Write failed');
    vi.mocked(getAppMetaValue).mockRejectedValue(new Error('Read failed'));
    await expect(getStudioViewPreferences()).rejects.toThrow('Read failed');
  });
});
