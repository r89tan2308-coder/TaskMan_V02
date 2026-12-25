import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three';
import { StudioShadowCache } from './studioShadowCache';

function fixture() {
  const scene = new Scene();
  const group = new Group();
  const cap = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  cap.castShadow = true;
  group.add(cap);
  scene.add(group);
  return { scene, group, cap, cache: new StudioShadowCache() };
}

describe('Studio scroll shadows', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('skips scene traversal during motion and requests one frame for the final pose', () => {
    const { scene, group, cache } = fixture();
    const inspect = vi.spyOn(cache, 'changed');
    const invalidate = vi.fn();
    const frame = (position: number) => {
      group.position.y = position;
      return cache.shouldBake(scene, position, false, invalidate);
    };
    expect(frame(0)).toBe(true);
    for (let i = 1; i <= 4; i++) {
      vi.advanceTimersByTime(16);
      expect(frame(i / 10)).toBe(false);
    }
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);
    // One interval after the first skipped frame (16 + 80 ms).
    vi.advanceTimersByTime(31);
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(frame(0.4)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(frame(0.4)).toBe(false);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses a natural scroll frame instead of waking the canvas while a swipe continues', () => {
    const { scene, group, cache } = fixture();
    const invalidate = vi.fn();
    expect(cache.shouldBake(scene, 0, false, invalidate)).toBe(true);
    vi.advanceTimersByTime(32);
    group.position.y = 0.2;
    expect(cache.shouldBake(scene, 0.2, false, invalidate)).toBe(false);
    vi.advanceTimersByTime(50);
    expect(invalidate).not.toHaveBeenCalled();
    group.position.y = 0.6;
    expect(cache.shouldBake(scene, 0.6, false, invalidate)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('immediately honors light or resize requests and cancels redundant work', () => {
    const { scene, group, cache } = fixture();
    const invalidate = vi.fn();
    expect(cache.shouldBake(scene, 0, false, invalidate)).toBe(true);
    group.position.y += 1;
    expect(cache.shouldBake(scene, 1, false, invalidate)).toBe(false);
    expect(cache.shouldBake(scene, 1, true, invalidate)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(invalidate).not.toHaveBeenCalled();
    expect(cache.shouldBake(scene, 1, false, invalidate)).toBe(false);
    expect(cache.shouldBake(scene, 1, true, invalidate)).toBe(true);
  });

  it('keeps press animations responsive while the list is stationary', () => {
    const { scene, cap, cache } = fixture();
    const invalidate = vi.fn();
    for (const z of [0, -0.1, -0.2, 0]) {
      cap.position.z = z;
      expect(cache.shouldBake(scene, 0, false, invalidate)).toBe(true);
      vi.advanceTimersByTime(16);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops the trailing frame when realistic lighting is turned off', () => {
    const { scene, cache } = fixture();
    const invalidate = vi.fn();
    cache.shouldBake(scene, 0, false, invalidate);
    cache.shouldBake(scene, 0.5, false, invalidate);
    expect(vi.getTimerCount()).toBe(1);
    cache.cancelPending();
    vi.advanceTimersByTime(100);
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('Studio fixed-light shadow cache', () => {
  it('bakes once and reuses an unchanged scene', () => {
    const { scene, cache } = fixture();
    expect(cache.changed(scene)).toBe(true);
    expect(cache.changed(scene)).toBe(false);
  });
  it('tracks physical cap travel and its return, including parent transforms', () => {
    const { scene, group, cache } = fixture();
    cache.changed(scene);
    group.position.z = -0.14;
    expect(cache.changed(scene)).toBe(true);
    expect(cache.changed(scene)).toBe(false);
    group.position.z = 0;
    expect(cache.changed(scene)).toBe(true);
  });
  it('does not rebake for the view camera or material hover tint', () => {
    const { scene, cap, cache } = fixture();
    const camera = new PerspectiveCamera();
    scene.add(camera);
    cache.changed(scene);
    camera.position.set(2, 3, 10);
    cap.material.color.set('#a5d5e8');
    expect(cache.changed(scene)).toBe(false);
  });
  it('updates for hidden/removed objects and replacement geometry', () => {
    const { scene, group, cap, cache } = fixture();
    cache.changed(scene);
    group.visible = false;
    expect(cache.changed(scene)).toBe(true);
    group.visible = true;
    expect(cache.changed(scene)).toBe(true);
    cap.geometry = new BoxGeometry(2, 1, 1);
    expect(cache.changed(scene)).toBe(true);
    scene.remove(group);
    expect(cache.changed(scene)).toBe(true);
  });
  it('reuses the map when a hover tint replaces a mesh with an identical clone', () => {
    const { scene, group, cap, cache } = fixture();
    cache.changed(scene);
    const clone = cap.clone();
    clone.material = cap.material.clone();
    clone.material.color.set('#dff2ff');
    group.remove(cap);
    group.add(clone);
    expect(cache.changed(scene)).toBe(false);
  });
  it('ignores receiving-only skins moving, hiding or being removed', () => {
    const { scene, cache } = fixture();
    const receiver = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    receiver.receiveShadow = true;
    receiver.castShadow = false;
    cache.changed(scene);
    scene.add(receiver);
    expect(cache.changed(scene)).toBe(false);
    receiver.position.set(1, 2, 0.003);
    expect(cache.changed(scene)).toBe(false);
    receiver.visible = false;
    expect(cache.changed(scene)).toBe(false);
    scene.remove(receiver);
    expect(cache.changed(scene)).toBe(false);
  });
  it('rebakes when an actual caster is enabled or disabled, regardless of receiving', () => {
    const { scene, cap, cache } = fixture();
    cap.receiveShadow = true;
    cache.changed(scene);
    cap.castShadow = false;
    expect(cache.changed(scene)).toBe(true);
    expect(cache.changed(scene)).toBe(false);
    cap.receiveShadow = false;
    expect(cache.changed(scene)).toBe(false);
    cap.castShadow = true;
    expect(cache.changed(scene)).toBe(true);
  });
});
