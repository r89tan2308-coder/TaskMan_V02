import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { DirectionalLight } from 'three';
import { StudioShadowCache } from './studioShadowCache';
import { StudioLightScheduler, type StudioLightPosition } from './studioDynamicLight';
import type { createStudioDragInteraction } from './studioView';

/** Disable expensive passes and release their render targets, not the 3D desk. */
export function StudioLightingMode({ enabled }: { enabled: boolean }) {
  const { gl, scene, invalidate } = useThree();
  useLayoutEffect(() => {
    gl.shadowMap.enabled = enabled;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = enabled;
    const light = scene.getObjectByName('STUDIO_TopLight');
    if (light instanceof DirectionalLight) {
      light.castShadow = enabled;
      light.shadow.needsUpdate = enabled;
      if (!enabled) {
        light.shadow.dispose();
        light.shadow.map = null;
        light.shadow.mapPass = null;
      }
    }
    if (!enabled && import.meta.env.DEV) {
      const host = gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
      if (host) host.dataset.studioShadowBakes = '0';
    }
    invalidate();
  }, [enabled, gl, invalidate, scene]);
  return null;
}

/** A view-driven top light with one finite trailing timer; never an idle loop. */
export function StudioReactiveLight({ enabled, interaction }: {
  enabled: boolean; interaction: ReturnType<typeof createStudioDragInteraction>;
}) {
  const { gl, scene, invalidate } = useThree();
  useLayoutEffect(() => {
    const light = scene.getObjectByName('STUDIO_TopLight');
    if (!(light instanceof DirectionalLight)) return;
    const scheduler = new StudioLightScheduler();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let suspended = document.hidden;
    let disposed = false;
    const apply = (position: StudioLightPosition | null) => {
      if (disposed || !position || light.position.toArray().every((value, i) => value === position[i])) return;
      light.position.set(...position);
      // The geometry cache intentionally excludes the camera/light transform.
      // Only an emitted light pose dirties its map, not every camera frame.
      if (enabled) {
        light.shadow.needsUpdate = true;
        gl.shadowMap.needsUpdate = true;
      }
      invalidate();
    };
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
      scheduler.cancel();
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = undefined;
      const deadline = scheduler.pendingDeadline;
      if (disposed || suspended || deadline === null) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (disposed || suspended) return;
        apply(scheduler.flush(performance.now()));
        schedule();
      }, Math.max(1, Math.ceil(deadline - performance.now())));
    };
    if (!enabled) {
      apply(scheduler.reset(performance.now()));
      return () => { disposed = true; cancel(); };
    }
    apply(scheduler.rebase(performance.now(), interaction.getView()));
    const unsubscribe = interaction.subscribeView((view) => {
      if (suspended) return;
      apply(scheduler.update(performance.now(), view));
      schedule();
    });
    const unsubscribeReset = interaction.onViewReset(() => {
      cancel();
      if (!suspended) apply(scheduler.reset(performance.now()));
    });
    const pause = () => { suspended = true; cancel(); };
    const resume = () => {
      if (document.hidden) return;
      suspended = false;
      apply(scheduler.rebase(performance.now(), interaction.getView()));
    };
    const visibility = () => { if (document.hidden) pause(); else resume(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    return () => {
      disposed = true;
      cancel();
      unsubscribe();
      unsubscribeReset();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
    };
  }, [enabled, gl, interaction, invalidate, scene]);
  return null;
}

/** One small, hardware-filtered PCF map; no continuous render or blur passes. */
export function StudioShadowCacheUpdater({ width, height, motion }: {
  width: number; height: number; motion: { readonly position: number };
}) {
  const { gl, scene, invalidate } = useThree();
  const cache = useRef(new StudioShadowCache());
  const bakes = useRef(0);
  useLayoutEffect(() => {
    const current = cache.current;
    const light = scene.getObjectByName('STUDIO_TopLight');
    if (light instanceof DirectionalLight) light.shadow.camera.updateProjectionMatrix();
    gl.shadowMap.needsUpdate = true;
    invalidate();
    return () => current.cancelPending();
  }, [gl, height, invalidate, scene, width]);
  useFrame(() => {
    if (!cache.current.shouldBake(scene, motion.position, gl.shadowMap.needsUpdate, invalidate)) return;
    gl.shadowMap.needsUpdate = true;
    bakes.current += 1;
    if (import.meta.env.DEV) {
      const host = gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
      if (host) host.dataset.studioShadowBakes = String(bakes.current);
    }
  });
  return null;
}

/** Shadow-only top skin prevents bright metal reflections washing out contact. */
export function StudioShadowReceiver({ width, height, position, opacity = 0.18 }: {
  width: number; height: number; position: [number, number, number]; opacity?: number;
}) {
  return <mesh position={position} castShadow={false} receiveShadow raycast={() => undefined}>
    <planeGeometry args={[width, height]} />
    <shadowMaterial color="#162938" opacity={opacity} transparent depthWrite={false} />
  </mesh>;
}
