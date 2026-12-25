import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';
import {
  DEFAULT_STUDIO_COMPLETION_LIQUID,
  STUDIO_COMPLETION_LIQUID_META_KEY,
  getStudioCompletionLiquid,
  normalizeStudioCompletionLiquid,
  setStudioCompletionLiquid
} from './studioLiquidPreferences';

vi.mock('../../db/repositories/appMetaRepo', () => ({
  getAppMetaValue: vi.fn(),
  setAppMetaValue: vi.fn()
}));

describe('Studio completion liquid preference', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('enables the optional effect by default under its own appMeta key', () => {
    expect(DEFAULT_STUDIO_COMPLETION_LIQUID).toBe(true);
    expect(STUDIO_COMPLETION_LIQUID_META_KEY).toBe('studioCompletionLiquid');
  });

  it.each([true, false])('preserves an explicitly saved boolean %s', async (value) => {
    vi.mocked(getAppMetaValue).mockResolvedValue(value);
    expect(normalizeStudioCompletionLiquid(value)).toBe(value);
    await expect(getStudioCompletionLiquid()).resolves.toBe(value);
    expect(getAppMetaValue).toHaveBeenCalledWith(STUDIO_COMPLETION_LIQUID_META_KEY);
  });

  it.each([undefined, null, 'false', 'true', '', 0, 1, {}, []])('defaults invalid or absent data %j to true', async (value) => {
    vi.mocked(getAppMetaValue).mockResolvedValue(value);
    expect(normalizeStudioCompletionLiquid(value)).toBe(true);
    await expect(getStudioCompletionLiquid()).resolves.toBe(true);
  });

  it('persists only its effect preference key and waits for the write', async () => {
    let finish!: () => void;
    const saved = new Promise<void>((resolve) => { finish = resolve; });
    vi.mocked(setAppMetaValue).mockReturnValue(saved);
    const committed = vi.fn();
    const saving = setStudioCompletionLiquid(false).then(committed);
    expect(setAppMetaValue).toHaveBeenCalledExactlyOnceWith(STUDIO_COMPLETION_LIQUID_META_KEY, false);
    await Promise.resolve();
    expect(committed).not.toHaveBeenCalled();
    finish();
    await saving;
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('propagates write failures so the checkbox retains the old value and shows an error', async () => {
    const failure = new Error('Quota exceeded');
    vi.mocked(setAppMetaValue).mockRejectedValue(failure);
    await expect(setStudioCompletionLiquid(false)).rejects.toBe(failure);
  });

  it('does not disguise a database read failure as a saved default', async () => {
    const failure = new Error('Database unavailable');
    vi.mocked(getAppMetaValue).mockRejectedValue(failure);
    await expect(getStudioCompletionLiquid()).rejects.toBe(failure);
  });
});
