import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh,
  MeshBasicMaterial, MeshPhysicalMaterial, Object3D, SphereGeometry
} from 'three';
import { STUDIO_LIQUID, StudioLiquidTimeline, sampleStudioLiquidBurst } from './studioLiquidAnimation';
import type { StudioLiquidBurst } from './studioLiquidEvents';
import type { StudioLiquidSurfaceRegistry } from './studioLiquidSurfaces';

export type { StudioLiquidBurst } from './studioLiquidEvents';

const NO_RAYCAST = () => undefined;
const MAX_INSTANCES = STUDIO_LIQUID.maxBursts * STUDIO_LIQUID.instancesPerBurst;

/** Add one instance alpha attribute to Three's existing PBR/basic shaders. */
function withInstanceAlpha<T extends MeshPhysicalMaterial | MeshBasicMaterial>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float studioLiquidAlpha;\nvarying float vStudioLiquidAlpha;\n'
      + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvStudioLiquidAlpha = studioLiquidAlpha;');
    shader.fragmentShader = 'varying float vStudioLiquidAlpha;\n'
      + shader.fragmentShader.replace('#include <alphamap_fragment>',
        '#include <alphamap_fragment>\ndiffuseColor.a *= vStudioLiquidAlpha;');
  };
  material.customProgramCacheKey = () => 'studio-liquid-instance-alpha-v1';
  return material;
}

/**
 * Two instanced draws while alive, zero when idle. The green body uses the
 * desk's existing reflection environment; there is deliberately no transmission
 * framebuffer, texture generation, bloom, shadow participation or idle timer.
 */
export function StudioCompletionLiquid({ burst, enabled, reducedMotion, layoutKey, surfaces }: {
  burst: StudioLiquidBurst | null;
  enabled: boolean;
  reducedMotion: boolean;
  layoutKey: string;
  surfaces: StudioLiquidSurfaceRegistry;
}) {
  const { gl, invalidate } = useThree();
  const bodies = useRef<InstancedMesh>(null);
  const glints = useRef<InstancedMesh>(null);
  const timeline = useMemo(() => new StudioLiquidTimeline(), []);
  const transform = useMemo(() => new Object3D(), []);
  const latest = useRef({ burst, enabled, reducedMotion });
  latest.current = { burst, enabled, reducedMotion };
  const previousLayout = useRef(layoutKey);
  const paused = useRef(false);
  const frames = useRef(0);
  const surfaceCount = useRef(0);
  const host = useRef<HTMLElement | null>(null);
  const resources = useMemo(() => {
    const geometry = new SphereGeometry(1, 12, 8);
    const alpha = new InstancedBufferAttribute(new Float32Array(MAX_INSTANCES), 1);
    alpha.setUsage(DynamicDrawUsage);
    geometry.setAttribute('studioLiquidAlpha', alpha);
    const body = withInstanceAlpha(new MeshPhysicalMaterial({
      name: 'StudioLiquidEmerald', color: '#1b9370', metalness: 0.02, roughness: 0.17,
      clearcoat: 0.65, clearcoatRoughness: 0.10, ior: 1.33, transmission: 0,
      transparent: true, opacity: 0.84, depthWrite: false, alphaTest: 0.002
    }));
    const glint = withInstanceAlpha(new MeshBasicMaterial({
      name: 'StudioLiquidSoftGlint', color: '#d4f2dc', transparent: true,
      opacity: 0.68, depthWrite: false, toneMapped: false, alphaTest: 0.002
    }));
    return { geometry, alpha, body, glint };
  }, []);

  const publish = useCallback(() => {
    if (!import.meta.env.DEV || !host.current) return;
    host.current.dataset.studioLiquidActive = String(timeline.activeCount);
    host.current.dataset.studioLiquidEmitted = String(timeline.emitted);
    host.current.dataset.studioLiquidFrames = String(frames.current);
    host.current.dataset.studioLiquidDraws = timeline.activeCount ? '2' : '0';
    host.current.dataset.studioLiquidContacts = String(timeline.contacts);
    host.current.dataset.studioLiquidSurfaces = String(surfaceCount.current);
  }, [timeline]);

  const clear = useCallback(() => {
    const hadLive = timeline.activeCount > 0;
    timeline.clear();
    for (const mesh of [bodies.current, glints.current]) {
      if (mesh) { mesh.count = 0; mesh.visible = false; }
    }
    publish();
    if (hadLive) invalidate();
  }, [invalidate, publish, timeline]);

  useLayoutEffect(() => {
    host.current = gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
    paused.current = document.hidden || !document.hasFocus();
    for (const mesh of [bodies.current, glints.current]) {
      if (mesh) { mesh.count = 0; mesh.visible = false; mesh.instanceMatrix.setUsage(DynamicDrawUsage); }
    }
    publish();
    const pause = () => {
      paused.current = true;
      // A confirmation arriving while suspended is consumed, never replayed.
      timeline.offer(latest.current.burst, performance.now(), false);
      clear();
    };
    const resume = () => { paused.current = document.hidden; };
    const visibility = () => { if (document.hidden) pause(); else resume(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      timeline.clear();
      if (host.current && import.meta.env.DEV) {
        for (const key of ['studioLiquidActive', 'studioLiquidEmitted', 'studioLiquidFrames', 'studioLiquidDraws', 'studioLiquidContacts', 'studioLiquidSurfaces']) {
          delete host.current.dataset[key];
        }
      }
      host.current = null;
    };
  }, [clear, gl, publish, timeline]);

  useLayoutEffect(() => {
    const layoutChanged = previousLayout.current !== layoutKey;
    previousLayout.current = layoutKey;
    const allowed = enabled && !reducedMotion && !paused.current && !document.hidden;
    if (layoutChanged || !allowed || !burst) {
      timeline.offer(burst, performance.now(), false);
      clear();
      return;
    }
    if (timeline.offer(burst, performance.now())) { publish(); invalidate(); }
  }, [burst, clear, enabled, invalidate, layoutKey, publish, reducedMotion, timeline]);

  useLayoutEffect(() => {
    // dispose=null opts this shared-resource group out of R3F's recursive
    // disposal. InstancedMesh also owns matrix GPU buffers, separately from its
    // geometry; capture both handles before React clears the refs on unmount.
    const ownedBodies = bodies.current;
    const ownedGlints = glints.current;
    return () => {
      ownedBodies?.dispose();
      ownedGlints?.dispose();
      resources.geometry.dispose();
      resources.body.dispose();
      resources.glint.dispose();
    };
  }, [resources]);

  useFrame(() => {
    if (!timeline.activeCount || !bodies.current || !glints.current) return;
    if (!latest.current.enabled || latest.current.reducedMotion || paused.current || document.hidden) {
      clear();
      return;
    }
    const before = timeline.activeCount;
    const contactsBefore = timeline.contacts;
    const now = performance.now();
    // Sample the same rendered parts that the user can press, after their
    // useStudioPress(-1) transform update. No geometry traversal or idle work.
    const colliders = surfaces.sample();
    surfaceCount.current = colliders.length;
    const live = timeline.advance(now, colliders);
    let count = 0;
    for (const active of live) {
      for (const pose of sampleStudioLiquidBurst(active, now)) {
        if (count >= MAX_INSTANCES) break;
        transform.position.set(pose.x, pose.y, pose.z);
        transform.rotation.set(0, 0, pose.angle);
        transform.scale.set(pose.sx, pose.sy, pose.sz);
        transform.updateMatrix();
        bodies.current.setMatrixAt(count, transform.matrix);
        const isPool = pose.kind === 'meniscus';
        const isWet = pose.kind === 'wet';
        transform.position.set(pose.x - pose.sx * 0.28, pose.y + pose.sy * 0.21, pose.z + pose.sz * 0.79);
        transform.scale.set(pose.sx * (isWet ? 0.16 : isPool ? 0.40 : 0.19),
          pose.sy * (isWet ? 0.10 : isPool ? 0.19 : 0.48), pose.sz * 0.13);
        transform.updateMatrix();
        glints.current.setMatrixAt(count, transform.matrix);
        resources.alpha.setX(count, pose.alpha);
        count += 1;
      }
    }
    for (const mesh of [bodies.current, glints.current]) {
      mesh.count = count;
      mesh.visible = count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
    resources.alpha.needsUpdate = true;
    frames.current += 1;
    if (before !== timeline.activeCount || contactsBefore !== timeline.contacts) publish();
    if (timeline.activeCount) invalidate();
  });

  return <group name="STUDIO_CompletionLiquid" dispose={null}>
    <instancedMesh ref={bodies} name="STUDIO_LiquidBodies"
      args={[resources.geometry, resources.body, MAX_INSTANCES]}
      castShadow={false} receiveShadow={false} frustumCulled={false} raycast={NO_RAYCAST} />
    <instancedMesh ref={glints} name="STUDIO_LiquidGlints"
      args={[resources.geometry, resources.glint, MAX_INSTANCES]}
      castShadow={false} receiveShadow={false} frustumCulled={false} raycast={NO_RAYCAST} />
  </group>;
}
