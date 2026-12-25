import { getAppMetaValue, setAppMetaValue } from '../../db/repositories/appMetaRepo';

export const STUDIO_REALISTIC_LIGHTING_META_KEY = 'studioRealisticLighting';
export const DEFAULT_STUDIO_REALISTIC_LIGHTING = true;

export function normalizeStudioRealisticLighting(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_STUDIO_REALISTIC_LIGHTING;
}

export async function getStudioRealisticLighting(): Promise<boolean> {
  return normalizeStudioRealisticLighting(await getAppMetaValue<unknown>(STUDIO_REALISTIC_LIGHTING_META_KEY));
}

/** Resolve only after persistence; callers commit their controlled state next. */
export async function setStudioRealisticLighting(enabled: boolean): Promise<void> {
  await setAppMetaValue(STUDIO_REALISTIC_LIGHTING_META_KEY, enabled);
}
