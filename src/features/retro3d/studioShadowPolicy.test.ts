import { describe, expect, it, vi } from 'vitest';
import { BackSide, DoubleSide, FrontSide, MeshStandardMaterial, PCFShadowMap, Texture } from 'three';
import { createStudioShadowMaterials, isStudioClosedShadowMaterial, STUDIO_SHADOW_POLICY } from './studioShadowPolicy';

describe('Studio PCF shadow policy', () => {
  it('limits backface casting to the 16 audited template/material combinations', () => {
    const templates = { Card: ['Rubber', 'Enamel', 'Screen'], Dial: ['Rubber', 'Metal', 'Screen', 'Enamel'],
      Key: ['Rubber', 'Metal', 'Enamel'], Knob: ['Rubber', 'Metal', 'Teal'], Panel: ['Rubber', 'Metal', 'Enamel'] };
    let count = 0;
    for (const [part, surfaces] of Object.entries(templates)) for (const surface of surfaces) {
      expect(isStudioClosedShadowMaterial(`STUDIO_${part}`, `STUDIO_${surface}_Precision_${part}`)).toBe(true);
      count++;
    }
    expect(count).toBe(16);
    expect(isStudioClosedShadowMaterial('STUDIO_Card', 'STUDIO_Screen_Precision_Dial')).toBe(false);
    expect(isStudioClosedShadowMaterial('STUDIO_Card', 'STUDIO_Unknown_Precision_Card')).toBe(false);
    expect(isStudioClosedShadowMaterial('STUDIO_Plane', 'STUDIO_Screen_Precision_Plane')).toBe(false);
    expect(isStudioClosedShadowMaterial('constructor', 'constructor')).toBe(false);
  });
  it('keeps one 1024 hardware-filtered map and the existing restrained bias', () => {
    expect(STUDIO_SHADOW_POLICY).toEqual({ type: PCFShadowMap, mapSize: 1024, radius: 2.5,
      bias: -0.00008, normalBias: 0.015, intensity: 0.8, autoUpdate: false });
    expect(Object.isFrozen(STUDIO_SHADOW_POLICY)).toBe(true);
  });

  it('uses backfaces only for a closed opaque shell without changing its visible PBR material', () => {
    const texture = new Texture();
    const original = new MeshStandardMaterial({ color: '#192931', metalness: 0.04, roughness: 1,
      side: DoubleSide, map: texture, normalMap: texture, roughnessMap: texture, aoMap: texture });
    const policy = createStudioShadowMaterials();
    const material = policy.forMaterial(original, true) as MeshStandardMaterial;
    expect(material).not.toBe(original);
    expect(material.shadowSide).toBe(BackSide);
    expect(original.shadowSide).toBe(null);
    expect(material.side).toBe(DoubleSide);
    expect(original.side).toBe(DoubleSide);
    expect(material.color.equals(original.color)).toBe(true);
    expect(material.metalness).toBe(original.metalness);
    expect(material.roughness).toBe(original.roughness);
    expect(material.normalScale.equals(original.normalScale)).toBe(true);
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'aoMap'] as const) expect(material[slot]).toBe(texture);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(original.depthWrite);
  });

  it('leaves a thin/open plane on its authored casting side', () => {
    const original = new MeshStandardMaterial({ side: FrontSide });
    const policy = createStudioShadowMaterials();
    expect(policy.forMaterial(original, false)).toBe(original);
    expect(original.shadowSide).toBe(null);
    expect(policy.materials).toHaveLength(0);
  });

  it.each(['transparent', 'partial-opacity', 'cutout', 'hashed'] as const)('preserves %s casting semantics', (kind) => {
    const original = new MeshStandardMaterial();
    if (kind === 'transparent') original.transparent = true;
    if (kind === 'partial-opacity') original.opacity = 0.6;
    if (kind === 'cutout') original.alphaTest = 0.5;
    if (kind === 'hashed') original.alphaHash = true;
    const policy = createStudioShadowMaterials();
    expect(policy.forMaterial(original, true)).toBe(original);
    expect(original.shadowSide).toBe(null);
    expect(policy.materials).toHaveLength(0);
  });

  it('deduplicates owned variants without confusing closed and open geometry sharing a material', () => {
    const original = new MeshStandardMaterial({ side: DoubleSide });
    original.name = 'STUDIO_Enamel_Precision_Card';
    const policy = createStudioShadowMaterials('#e3f0fa');
    const closed = policy.forMaterial(original, true);
    const open = policy.forMaterial(original, false);
    expect(closed).not.toBe(open);
    expect(closed.shadowSide).toBe(BackSide);
    expect(open.shadowSide).toBe(null);
    expect(policy.forMaterial(original, true)).toBe(closed);
    expect(policy.forMaterial(original, false)).toBe(open);
    expect(policy.materials).toEqual([closed, open]);
  });

  it('retains the existing enamel-only hover tint and never tints the screen', () => {
    const enamel = new MeshStandardMaterial({ color: '#b0b9c0', side: DoubleSide });
    enamel.name = 'STUDIO_Enamel_Precision_Card';
    const screen = new MeshStandardMaterial({ color: '#192931', side: DoubleSide });
    screen.name = 'STUDIO_Screen_Precision_Card';
    const policy = createStudioShadowMaterials('#e3f0fa');
    const tinted = policy.forMaterial(enamel, true) as MeshStandardMaterial;
    const dark = policy.forMaterial(screen, true) as MeshStandardMaterial;
    expect(tinted.color.getHexString()).toBe('e3f0fa');
    expect(enamel.color.getHexString()).toBe('b0b9c0');
    expect(dark.color.equals(screen.color)).toBe(true);
    expect(tinted.side).toBe(DoubleSide);
    expect(dark.side).toBe(DoubleSide);
  });

  it('owns only unique material clones; disposing them never disposes cached originals or shared textures', () => {
    const texture = new Texture();
    const original = new MeshStandardMaterial({ map: texture });
    const originalDispose = vi.spyOn(original, 'dispose');
    const textureDispose = vi.spyOn(texture, 'dispose');
    const policy = createStudioShadowMaterials();
    const a = policy.forMaterial(original, true);
    policy.forMaterial(original, true);
    const disposed = vi.spyOn(a, 'dispose');
    policy.materials.forEach(material => material.dispose());
    expect(disposed).toHaveBeenCalledOnce();
    expect(originalDispose).not.toHaveBeenCalled();
    expect(textureDispose).not.toHaveBeenCalled();
  });

  it('avoids a redundant allocation for an already-correct, untinted material', () => {
    const original = new MeshStandardMaterial();
    original.shadowSide = BackSide;
    const policy = createStudioShadowMaterials();
    expect(policy.forMaterial(original, true)).toBe(original);
    expect(policy.materials).toHaveLength(0);
  });
});
