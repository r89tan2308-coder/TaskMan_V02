import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';

export const STUDIO_COMPLETION_LIQUID_META_KEY = 'studioCompletionLiquid';
export const DEFAULT_STUDIO_COMPLETION_LIQUID = true;

export function normalizeStudioCompletionLiquid(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_STUDIO_COMPLETION_LIQUID;
}

export async function getStudioCompletionLiquid(): Promise<boolean> {
  return normalizeStudioCompletionLiquid(await getAppMetaValue<unknown>(STUDIO_COMPLETION_LIQUID_META_KEY));
}

/** Resolve only after persistence; callers commit their controlled state next. */
export async function setStudioCompletionLiquid(enabled: boolean): Promise<void> {
  await setAppMetaValue(STUDIO_COMPLETION_LIQUID_META_KEY, enabled);
}
