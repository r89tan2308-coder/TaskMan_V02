import { beforeEach, describe, expect, it, vi } from 'vitest';

const appMetaMocks = vi.hoisted(() => ({
  getAppMetaValue: vi.fn<(key: string) => Promise<unknown>>(),
  setAppMetaValue: vi.fn<(key: string, value: unknown) => Promise<void>>()
}));

vi.mock('../../db/repositories/appMetaRepo', () => ({
  getAppMetaValue: appMetaMocks.getAppMetaValue,
  setAppMetaValue: appMetaMocks.setAppMetaValue
}));

import {
  DEFAULT_ELEGANT_INTERFACE_SCALE,
  DEFAULT_ELEGANT_SOUNDS_ENABLED,
  ELEGANT_INTERFACE_SCALE_META_KEY,
  ELEGANT_INTERFACE_SCALES,
  ELEGANT_PROGRESS_RING_ENABLED_META_KEY,
  ELEGANT_SOUNDS_ENABLED_META_KEY,
  getElegantInterfaceScale,
  getElegantProgressRingEnabled,
  getElegantSoundsEnabled,
  setElegantInterfaceScale,
  setElegantProgressRingEnabled,
  setElegantSoundsEnabled
} from './elegantPreferences';

describe('Elegant progress ring preferences', () => {
  beforeEach(() => {
    appMetaMocks.getAppMetaValue.mockReset();
    appMetaMocks.setAppMetaValue.mockReset();
  });

  it.each([undefined, null, 'false', 0])(
    'defaults to enabled for a non-boolean saved value: %p',
    async (savedValue) => {
      appMetaMocks.getAppMetaValue.mockResolvedValue(savedValue);

      await expect(getElegantProgressRingEnabled()).resolves.toBe(true);
      expect(appMetaMocks.getAppMetaValue).toHaveBeenCalledWith(
        ELEGANT_PROGRESS_RING_ENABLED_META_KEY
      );
    }
  );

  it.each([true, false])('preserves a saved boolean: %p', async (savedValue) => {
    appMetaMocks.getAppMetaValue.mockResolvedValue(savedValue);

    await expect(getElegantProgressRingEnabled()).resolves.toBe(savedValue);
  });

  it.each([true, false])('persists the requested value: %p', async (enabled) => {
    appMetaMocks.setAppMetaValue.mockResolvedValue(undefined);

    await setElegantProgressRingEnabled(enabled);

    expect(appMetaMocks.setAppMetaValue).toHaveBeenCalledWith(
      ELEGANT_PROGRESS_RING_ENABLED_META_KEY,
      enabled
    );
  });
});

describe('Elegant interface scale preferences', () => {
  beforeEach(() => {
    appMetaMocks.getAppMetaValue.mockReset();
    appMetaMocks.setAppMetaValue.mockReset();
  });

  it.each([undefined, null, '120', 0, 95, 105, 121, Number.NaN])(
    'defaults to 120 for an unsupported saved value: %p',
    async (savedValue) => {
      appMetaMocks.getAppMetaValue.mockResolvedValue(savedValue);

      await expect(getElegantInterfaceScale()).resolves.toBe(
        DEFAULT_ELEGANT_INTERFACE_SCALE
      );
      expect(appMetaMocks.getAppMetaValue).toHaveBeenCalledWith(
        ELEGANT_INTERFACE_SCALE_META_KEY
      );
    }
  );

  it.each(ELEGANT_INTERFACE_SCALES)('preserves a saved scale: %p', async (scale) => {
    appMetaMocks.getAppMetaValue.mockResolvedValue(scale);

    await expect(getElegantInterfaceScale()).resolves.toBe(scale);
  });

  it.each(ELEGANT_INTERFACE_SCALES)('persists the requested scale: %p', async (scale) => {
    appMetaMocks.setAppMetaValue.mockResolvedValue(undefined);

    await setElegantInterfaceScale(scale);

    expect(appMetaMocks.setAppMetaValue).toHaveBeenCalledWith(
      ELEGANT_INTERFACE_SCALE_META_KEY,
      scale
    );
  });
});

describe('Elegant sound preferences', () => {
  beforeEach(() => {
    appMetaMocks.getAppMetaValue.mockReset();
    appMetaMocks.setAppMetaValue.mockReset();
  });

  it.each([undefined, null, 'true', 0, 1, {}])(
    'defaults to enabled for a non-boolean saved value: %p',
    async (savedValue) => {
      appMetaMocks.getAppMetaValue.mockResolvedValue(savedValue);

      await expect(getElegantSoundsEnabled()).resolves.toBe(
        DEFAULT_ELEGANT_SOUNDS_ENABLED
      );
      expect(appMetaMocks.getAppMetaValue).toHaveBeenCalledWith(
        ELEGANT_SOUNDS_ENABLED_META_KEY
      );
    }
  );

  it.each([true, false])('preserves a saved boolean: %p', async (savedValue) => {
    appMetaMocks.getAppMetaValue.mockResolvedValue(savedValue);

    await expect(getElegantSoundsEnabled()).resolves.toBe(savedValue);
  });

  it.each([true, false])('persists the requested value: %p', async (enabled) => {
    appMetaMocks.setAppMetaValue.mockResolvedValue(undefined);

    await setElegantSoundsEnabled(enabled);

    expect(appMetaMocks.setAppMetaValue).toHaveBeenCalledWith(
      ELEGANT_SOUNDS_ENABLED_META_KEY,
      enabled
    );
  });
});
