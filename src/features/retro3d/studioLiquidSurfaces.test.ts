import { describe, expect, it, vi } from 'vitest';
import { Group, Object3D, PerspectiveCamera, Scene } from 'three';
import { STUDIO_LIQUID_SURFACE_LIMIT, StudioLiquidSurfaceRegistry } from './studioLiquidSurfaces';

const dimensions = [2, 1, 0.4] as const;

describe('Studio liquid explicit surface registry', () => {
  it('samples local dimensions as a centred silhouette with its front-face Z', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const part = new Group();
    part.position.set(3, -2, 0.5);
    registry.register(part, 'key', dimensions);
    expect(registry.sample()).toEqual([
      { id: part.uuid, role: 'key', x: 3, y: -2, z: 0.7, width: 2, height: 1 }
    ]);
  });

  it('includes nested parent translation and scale plus the desired/source Part normalization', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const scene = new Scene();
    const desk = new Group();
    const row = new Group();
    const part = new Group();
    scene.add(desk);
    desk.add(row);
    row.add(part);
    desk.position.set(10, 20, 1);
    desk.scale.set(2, 3, 4);
    row.position.set(1, -2, 0.5);
    row.scale.set(0.5, 2, 0.25);
    part.position.set(-2, 1, 0.2);
    part.scale.set(0.1, 0.05, 0.2);
    registry.register(part, 'card', [10, 20, 2]);
    const surface = registry.sample()[0];
    expect(surface.x).toBeCloseTo(10);
    expect(surface.y).toBeCloseTo(20);
    expect(surface.z).toBeCloseTo(3.4);
    expect(surface.width).toBeCloseTo(1);
    expect(surface.height).toBeCloseTo(6);
  });

  it('follows the actual physical press and release without requiring scene.updateMatrixWorld', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const press = new Group();
    const part = new Group();
    press.add(part);
    registry.register(part, 'round', [0.46, 0.46, 0.30]);
    const resting = registry.sample()[0];
    expect(resting.z).toBeCloseTo(0.15);
    press.position.set(0, -0.042, -0.105);
    press.scale.setScalar(0.985);
    const pressed = registry.sample()[0];
    expect(pressed).toBe(resting);
    expect(pressed.y).toBeCloseTo(-0.042);
    expect(pressed.z).toBeCloseTo(-0.105 + 0.30 * 0.985 / 2);
    expect(pressed.width).toBeCloseTo(0.46 * 0.985);
    press.position.set(0, 0, 0);
    press.scale.setScalar(1);
    expect(registry.sample()[0].z).toBeCloseTo(0.15);
  });

  it('skips a hidden Part or any hidden ancestor, then restores the same surface object', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const grandparent = new Group();
    const parent = new Group();
    const part = new Group();
    grandparent.add(parent);
    parent.add(part);
    registry.register(part, 'key', dimensions);
    const surface = registry.sample()[0];
    for (const node of [part, parent, grandparent]) {
      node.visible = false;
      expect(registry.sample()).toHaveLength(0);
      node.visible = true;
      expect(registry.sample()[0]).toBe(surface);
    }
  });

  it('reuses its output array and surface objects on every sample', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const first = new Group();
    const second = new Group();
    registry.register(first, 'key', dimensions);
    registry.register(second, 'round', dimensions);
    const output = registry.sample();
    const surface = output[1];
    expect(registry.sample()).toBe(output);
    first.visible = false;
    second.position.x = 7;
    expect(registry.sample()).toBe(output);
    expect(output).toHaveLength(1);
    expect(output[0]).toBe(surface);
    expect(surface.x).toBe(7);
  });

  it('unregisters idempotently and ignores stale cleanup after same-ref re-registration', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const part = new Group();
    const cleanupOld = registry.register(part, 'key', dimensions);
    const cleanupNew = registry.register(part, 'round', [1, 1, 0.2]);
    cleanupOld();
    cleanupOld();
    expect(registry.sample()).toHaveLength(1);
    expect(registry.sample()[0].role).toBe('round');
    cleanupNew();
    cleanupNew();
    expect(registry.sample()).toHaveLength(0);
  });

  it('releases unmounted/tinted clones instead of accumulating stale surfaces', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    let cleanup = () => undefined;
    let latest = new Group();
    for (let index = 0; index < 100; index++) {
      cleanup();
      latest = new Group();
      cleanup = registry.register(latest, 'key', dimensions);
      expect(registry.sample()).toHaveLength(1);
      expect(registry.sample()[0].id).toBe(latest.uuid);
    }
    cleanup();
    expect(registry.sample()).toHaveLength(0);
  });

  it.each([0, NaN, Infinity, -Infinity])('skips invalid sampled scale %s and recovers after correction', (bad) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      const registry = new StudioLiquidSurfaceRegistry();
      const parent = new Group();
      const part = new Group();
      parent.add(part);
      registry.register(part, 'card', dimensions);
      parent.scale[axis] = bad;
      expect(registry.sample()).toHaveLength(0);
      parent.scale[axis] = 1;
      expect(registry.sample()).toHaveLength(1);
    }
  });

  it('uses absolute dimensions for a mirrored but non-degenerate transform', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const part = new Group();
    part.scale.set(-2, 3, -4);
    registry.register(part, 'card', dimensions);
    expect(registry.sample()[0]).toMatchObject({ width: 4, height: 3, z: 0.8 });
  });

  it.each([NaN, Infinity, -Infinity])('skips non-finite world position %s', (bad) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      const registry = new StudioLiquidSurfaceRegistry();
      const part = new Group();
      registry.register(part, 'key', dimensions);
      part.position[axis] = bad;
      expect(registry.sample()).toHaveLength(0);
    }
  });

  it('rejects invalid registrations and copies valid local dimensions', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const part = new Group();
    for (const invalid of [[0, 1, 1], [-1, 1, 1], [1, NaN, 1], [1, 1, Infinity], [1, 1]]) {
      expect(() => registry.register(part, 'key', invalid as unknown as typeof dimensions)()).not.toThrow();
    }
    registry.register(null as unknown as Object3D, 'key', dimensions)();
    registry.register(part, 'panel' as 'key', dimensions)();
    expect(registry.sample()).toHaveLength(0);
    const mutable: [number, number, number] = [2, 1, 0.4];
    registry.register(part, 'key', mutable);
    mutable[0] = 100;
    expect(registry.sample()[0].width).toBe(2);
  });

  it('bounds references at 64, evicts the oldest, and makes evicted cleanup harmless', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const parts: Group[] = [];
    const cleanups: Array<() => void> = [];
    for (let index = 0; index <= STUDIO_LIQUID_SURFACE_LIMIT; index++) {
      const part = new Group();
      parts.push(part);
      cleanups.push(registry.register(part, 'key', dimensions));
    }
    expect(registry.sample()).toHaveLength(STUDIO_LIQUID_SURFACE_LIMIT);
    expect(registry.sample().some((surface) => surface.id === parts[0].uuid)).toBe(false);
    registry.register(parts[0], 'round', dimensions);
    cleanups[0]();
    expect(registry.sample()).toHaveLength(STUDIO_LIQUID_SURFACE_LIMIT);
    expect(registry.sample().some((surface) => surface.id === parts[0].uuid)).toBe(true);
    expect(registry.sample().some((surface) => surface.id === parts[1].uuid)).toBe(false);
  });

  it('does no raycast, child traversal or update work until explicitly sampled', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const part = new Group();
    const child = new Group();
    part.add(child);
    const update = vi.spyOn(part, 'updateWorldMatrix');
    const childUpdate = vi.spyOn(child, 'updateWorldMatrix');
    const traverse = vi.spyOn(part, 'traverse');
    const raycast = vi.spyOn(part, 'raycast');
    registry.register(part, 'key', dimensions);
    expect(update).not.toHaveBeenCalled();
    registry.sample();
    expect(update).toHaveBeenCalledWith(true, false);
    expect(update).toHaveBeenCalledTimes(1);
    expect(childUpdate).not.toHaveBeenCalled();
    expect(traverse).not.toHaveBeenCalled();
    expect(raycast).not.toHaveBeenCalled();
  });

  it('does not change the world silhouette when the view camera or unrelated object moves', () => {
    const registry = new StudioLiquidSurfaceRegistry();
    const scene = new Scene();
    const part = new Group();
    const camera = new PerspectiveCamera();
    scene.add(part, camera);
    registry.register(part, 'key', dimensions);
    const initial = { ...registry.sample()[0] };
    camera.position.set(3, 4, 10);
    camera.lookAt(0, 0, 0);
    expect(registry.sample()[0]).toEqual(initial);
  });
});
