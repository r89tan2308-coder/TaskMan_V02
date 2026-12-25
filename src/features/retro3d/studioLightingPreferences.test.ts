import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';
import {
  DEFAULT_STUDIO_REALISTIC_LIGHTING,
  STUDIO_REALISTIC_LIGHTING_META_KEY,
  getStudioRealisticLighting,
  normalizeStudioRealisticLighting,
  setStudioRealisticLighting
} from './studioLightingPreferences';

vi.mock('../../db/repositories/appMetaRepo', () => ({
  getAppMetaValue: vi.fn(),
  setAppMetaValue: vi.fn()
}));

describe('Studio realistic lighting preference', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('preserves the current lighting by default', () => {
    expect(DEFAULT_STUDIO_REALISTIC_LIGHTING).toBe(true);
    expect(STUDIO_REALISTIC_LIGHTING_META_KEY).toBe('studioRealisticLighting');
  });

  it.each([true, false])('preserves an explicitly saved boolean %s', async (value) => {
    vi.mocked(getAppMetaValue).mockResolvedValue(value);
    expect(normalizeStudioRealisticLighting(value)).toBe(value);
    await expect(getStudioRealisticLighting()).resolves.toBe(value);
    expect(getAppMetaValue).toHaveBeenCalledWith(STUDIO_REALISTIC_LIGHTING_META_KEY);
  });

  it.each([undefined, null, 'false', 'true', '', 0, 1, {}, []])('defaults invalid or absent data %j to true', async (value) => {
    vi.mocked(getAppMetaValue).mockResolvedValue(value);
    expect(normalizeStudioRealisticLighting(value)).toBe(true);
    await expect(getStudioRealisticLighting()).resolves.toBe(true);
  });

  it('persists only its style-specific appMeta key and waits for the write', async () => {
    let finish!: () => void;
    const saved = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(setAppMetaValue).mockReturnValue(saved);
    const committed = vi.fn();
    const saving = setStudioRealisticLighting(false).then(committed);
    expect(setAppMetaValue).toHaveBeenCalledExactlyOnceWith(STUDIO_REALISTIC_LIGHTING_META_KEY, false);
    await Promise.resolve();
    expect(committed).not.toHaveBeenCalled();
    finish();
    await saving;
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('propagates write failures so the checkbox can retain the old value and show an error', async () => {
    const failure = new Error('Quota exceeded');
    vi.mocked(setAppMetaValue).mockRejectedValue(failure);
    await expect(setStudioRealisticLighting(false)).rejects.toBe(failure);
  });

  it('does not disguise a database read failure as a valid saved default', async () => {
    const failure = new Error('Database unavailable');
    vi.mocked(getAppMetaValue).mockRejectedValue(failure);
    await expect(getStudioRealisticLighting()).rejects.toBe(failure);
  });
});
