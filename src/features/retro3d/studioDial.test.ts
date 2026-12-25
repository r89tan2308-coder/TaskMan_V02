import { describe, expect, it } from 'vitest';
import { createStudioDialArcGeometry, studioDialDimensions, studioDialSweep } from './studioDial';

describe('Studio dial progress', () => {
  it.each([0, -1, NaN, Infinity, -Infinity])('does not create a false fill for %s', (value) => {
    expect(studioDialSweep(value).visible).toBe(false);
    expect(createStudioDialArcGeometry(value, 2.42)).toBeNull();
  });

  it.each([
    [0, 0, 1], [25, 1, 0], [50, 0, -1], [75, -1, 0], [100, 0, 1]
  ])('sweeps %i percent clockwise from twelve o’clock', (value, x, y) => {
    const sweep = studioDialSweep(value);
    expect(sweep.startAngle).toBe(Math.PI / 2);
    expect(Math.cos(sweep.endAngle)).toBeCloseTo(x, 12);
    expect(Math.sin(sweep.endAngle)).toBeCloseTo(y, 12);
    expect(sweep.startAngle - sweep.endAngle).toBeCloseTo(Math.PI * 2 * value / 100, 12);
  });

  it('retains the actual fractional value and caps overflow at one complete circle', () => {
    expect(studioDialSweep(12.375).percent).toBe(12.375);
    expect(studioDialSweep(99.9).full).toBe(false);
    expect(studioDialSweep(100).full).toBe(true);
    expect(studioDialSweep(900)).toEqual(studioDialSweep(100));
  });

  it.each([1.74, 2.42])('keeps the %s dial text and metal bezel clear', (diameter) => {
    const fill = studioDialDimensions(diameter);
    const track = studioDialDimensions(diameter, true);
    expect(fill.outerRadius - fill.innerRadius).toBeCloseTo(diameter * 0.051, 12);
    expect(fill.innerRadius - fill.bevel).toBeGreaterThan(track.innerRadius);
    expect(fill.outerRadius + fill.bevel).toBeLessThan(track.outerRadius);
    expect(track.innerRadius - track.bevel).toBeGreaterThan(diameter * 0.32);
    expect(track.outerRadius + track.bevel).toBeLessThan(diameter * 0.4335);
  });

  it.each([0.01, 25, 50, 75, 99.99, 100])('builds finite solid geometry at %s percent', (percent) => {
    const geometry = createStudioDialArcGeometry(percent, 2.42)!;
    geometry.computeBoundingBox();
    expect(geometry.attributes.position.count).toBeGreaterThan(0);
    expect(Array.from(geometry.attributes.position.array).every(Number.isFinite)).toBe(true);
    expect(Array.from(geometry.attributes.normal.array).every(Number.isFinite)).toBe(true);
    expect(geometry.boundingBox!.max.z - geometry.boundingBox!.min.z).toBeGreaterThan(0.02);
    const shapes = geometry.parameters.shapes;
    const shape = Array.isArray(shapes) ? shapes[0] : shapes;
    expect(shape.holes.length).toBe(percent === 100 ? 1 : 0);
    geometry.dispose();
  });

  it('places a quarter-circle on the upper right rather than the upper left', () => {
    const geometry = createStudioDialArcGeometry(25, 2.42)!;
    geometry.computeBoundingBox();
    const bevel = studioDialDimensions(2.42).bevel;
    expect(geometry.boundingBox!.min.x).toBeGreaterThanOrEqual(-bevel - 1e-6);
    expect(geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(-bevel - 1e-6);
    expect(geometry.boundingBox!.max.x).toBeGreaterThan(0.9);
    expect(geometry.boundingBox!.max.y).toBeGreaterThan(0.9);
    geometry.dispose();
  });
});
