import { describe, expect, it } from 'vitest';
import { studioSimpleShadowParameters } from './studioSimpleShadow';

describe('Studio inexpensive contact-shadow dimensions', () => {
  it('preserves the footprint and adds enough space for a complete soft fade', () => {
    const shadow = studioSimpleShadowParameters({ width: 4, height: 0.8 });
    expect(shadow.visible).toBe(true);
    expect(shadow.width).toBe(4);
    expect(shadow.height).toBe(0.8);
    expect(shadow.opacity).toBe(0.16);
    expect(shadow.planeWidth - shadow.width).toBeGreaterThan(shadow.softness * 2);
    expect(shadow.planeHeight - shadow.height).toBeGreaterThan(shadow.softness * 2);
  });

  it('keeps the fade distance absolute instead of stretching it with aspect ratio', () => {
    const square = studioSimpleShadowParameters({ width: 2, height: 2, softness: 0.08 });
    const wide = studioSimpleShadowParameters({ width: 10, height: 0.6, softness: 0.08 });
    expect(square.softness).toBe(0.08);
    expect(wide.softness).toBe(square.softness);
    expect(wide.planeWidth - wide.width).toBeCloseTo(square.planeWidth - square.width, 12);
    expect(wide.planeHeight - wide.height).toBeCloseTo(square.planeHeight - square.height, 12);
  });

  it('supports both rounded rectangles and round/oval footprints', () => {
    expect(studioSimpleShadowParameters({ width: 1, height: 2 }).round).toBe(false);
    expect(studioSimpleShadowParameters({ width: 1, height: 2, shape: 'round' }).round).toBe(true);
  });

  it.each([[0, 1], [-1, 1], [1, 0], [NaN, 1], [1, Infinity]])('does not draw invalid dimensions %s × %s', (width, height) => {
    const shadow = studioSimpleShadowParameters({ width, height });
    expect(shadow.visible).toBe(false);
    expect(Number.isFinite(shadow.planeWidth)).toBe(true);
    expect(Number.isFinite(shadow.planeHeight)).toBe(true);
  });

  it('treats zero opacity as absent and clamps malformed options safely', () => {
    expect(studioSimpleShadowParameters({ width: 1, height: 1, opacity: 0 }).visible).toBe(false);
    expect(studioSimpleShadowParameters({ width: 1, height: 1, opacity: -1 }).visible).toBe(false);
    expect(studioSimpleShadowParameters({ width: 1, height: 1, opacity: 5 }).opacity).toBe(1);
    expect(studioSimpleShadowParameters({ width: 1, height: 1, softness: -1 }).softness).toBeGreaterThan(0);
    const fallback = studioSimpleShadowParameters({ width: 1, height: 1, opacity: NaN, softness: Infinity });
    expect(fallback.opacity).toBe(0.16);
    expect(fallback.softness).toBe(0.075);
  });

  it('does not round a short key or a large panel into a pill', () => {
    const key = studioSimpleShadowParameters({ width: 1.4, height: 0.59 });
    const panel = studioSimpleShadowParameters({ width: 17, height: 10 });
    expect(key.radius).toBeLessThan(key.height / 4);
    expect(panel.radius).toBeLessThanOrEqual(0.12);
  });
});
