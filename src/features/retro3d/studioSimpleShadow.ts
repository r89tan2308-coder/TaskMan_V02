export type StudioSimpleShadowShape = 'rounded' | 'round';

export interface StudioSimpleShadowOptions {
  width: number;
  height: number;
  shape?: StudioSimpleShadowShape;
  opacity?: number;
  /** Fade distance in the same world units as width/height, not a UV fraction. */
  softness?: number;
}

export function studioSimpleShadowParameters({
  width, height, shape = 'rounded', opacity = 0.16, softness = 0.075
}: StudioSimpleShadowOptions) {
  const validSize = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  const safeWidth = validSize ? width : 0.001;
  const safeHeight = validSize ? height : 0.001;
  const alpha = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.16;
  const fade = Number.isFinite(softness) ? Math.max(0.002, Math.min(1, softness)) : 0.075;
  // Extra support beyond the soft edge avoids a hard rectangular crop. The
  // footprint itself remains exactly width × height, regardless of this pad.
  const padding = fade * 2 + 0.04;
  return {
    visible: validSize && alpha > 0,
    width: safeWidth,
    height: safeHeight,
    planeWidth: safeWidth + padding * 2,
    planeHeight: safeHeight + padding * 2,
    radius: Math.min(0.12, Math.min(safeWidth, safeHeight) * 0.16),
    softness: fade,
    opacity: alpha,
    round: shape === 'round'
  };
}
