import { BackSide, Material, MeshStandardMaterial, PCFShadowMap } from 'three';

/** One hardware-filtered depth map; receivers do not enter its caster pass. */
export const STUDIO_SHADOW_POLICY = Object.freeze({
  type: PCFShadowMap,
  mapSize: 1024,
  radius: 2.5,
  bias: -0.00008,
  normalBias: 0.015,
  intensity: 0.8,
  autoUpdate: false
});

// Audited studio-kit.glb: all 16 material primitives are closed, outward-oriented
// shells after welding position seams (no boundary/non-manifold edges). Keep the
// scope explicit: procedural planes and future unaudited materials must not lose
// their front-face casting merely because their visible side is DoubleSide.
const CLOSED_SHELLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  STUDIO_Card: Object.freeze(['Rubber', 'Enamel', 'Screen']),
  STUDIO_Dial: Object.freeze(['Rubber', 'Metal', 'Screen', 'Enamel']),
  STUDIO_Key: Object.freeze(['Rubber', 'Metal', 'Enamel']),
  STUDIO_Knob: Object.freeze(['Rubber', 'Metal', 'Teal']),
  STUDIO_Panel: Object.freeze(['Rubber', 'Metal', 'Enamel'])
});

export function isStudioClosedShadowMaterial(partName: string, materialName: string): boolean {
  const surfaces = Object.prototype.hasOwnProperty.call(CLOSED_SHELLS, partName) ? CLOSED_SHELLS[partName] : undefined;
  return Boolean(surfaces?.some(surface => materialName === `STUDIO_${surface}_Precision_${partName.slice(7)}`));
}

/** Own variants locally to a Part, never mutate useLoader's cached GLTF materials.
 * The caller supplies the audited closed-shell decision: an open plane must keep
 * its original shadow side. Textures and the visible material side stay shared.
 */
export function createStudioShadowMaterials(tint?: string) {
  const materials: Material[] = [];
  const variants = new Map<Material, Map<boolean, Material>>();
  const forMaterial = (original: Material, closedShell: boolean): Material => {
    const opaque = !original.transparent && original.opacity === 1 && original.alphaTest === 0 && !original.alphaHash;
    const backfaces = closedShell && opaque;
    const tinted = Boolean(tint && original instanceof MeshStandardMaterial && /Enamel/i.test(original.name));
    if ((!backfaces || original.shadowSide === BackSide) && !tinted) return original;
    let byShadowSide = variants.get(original);
    if (!byShadowSide) {
      byShadowSide = new Map();
      variants.set(original, byShadowSide);
    }
    const cached = byShadowSide.get(backfaces);
    if (cached) return cached;
    const material = original.clone();
    if (backfaces) material.shadowSide = BackSide;
    if (tinted && material instanceof MeshStandardMaterial) material.color.set(tint!);
    byShadowSide.set(backfaces, material);
    materials.push(material);
    return material;
  };
  return { forMaterial, materials };
}
