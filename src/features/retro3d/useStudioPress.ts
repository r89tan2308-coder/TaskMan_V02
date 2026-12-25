import { useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Group } from 'three';
import { StudioPressMotion, studioPressTransform, type StudioPressProfile } from './studioPress';

/** Move only the visual group; leave the sibling interaction target stationary. */
export function useStudioPress({ name, profile, disabled, reducedMotion, dragging }: {
  name: string;
  profile: StudioPressProfile;
  disabled: boolean;
  reducedMotion: boolean;
  dragging: boolean;
}) {
  const visual = useRef<Group>(null);
  const motion = useRef(new StudioPressMotion());
  const [pressed, setPressed] = useState(false);
  const invalidate = useThree((state) => state.invalidate);
  const gl = useThree((state) => state.gl);
  const active = useRef(false);

  const diagnose = useCallback((amount: number) => {
    if (!import.meta.env.DEV) return;
    const host = gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
    if (host) { host.dataset.studioPressedControl = name; host.dataset.studioPressAmount = amount.toFixed(3); }
  }, [gl, name]);

  const apply = useCallback((now: number) => {
    const sample = motion.current.sample(now);
    const target = visual.current;
    if (target) {
      const pose = studioPressTransform(sample.amount, profile);
      target.position.y = pose.y;
      target.position.z = pose.z;
      target.scale.setScalar(pose.scale);
    }
    if (active.current) diagnose(sample.amount);
    active.current = sample.needsFrame;
    if (sample.needsFrame) invalidate();
  }, [diagnose, invalidate, profile]);

  const onPress = useCallback((value: boolean) => {
    setPressed(value);
    motion.current.press(value, performance.now());
    active.current = true;
    invalidate();
  }, [invalidate]);
  const onAccepted = useCallback(() => {
    motion.current.accept(performance.now());
    active.current = true;
    invalidate();
  }, [invalidate]);
  const cancel = useCallback(() => {
    setPressed(false);
    const now = performance.now();
    const before = motion.current.sample(now);
    motion.current.cancel(now);
    if (!before.needsFrame && before.amount === 0) return;
    active.current = true;
    invalidate();
  }, [invalidate]);

  useLayoutEffect(() => {
    motion.current.setReducedMotion(reducedMotion);
    motion.current.setDisabled(disabled, performance.now());
    if (dragging) motion.current.cancel(performance.now());
    apply(performance.now());
    invalidate();
  }, [apply, disabled, dragging, invalidate, reducedMotion]);

  useEffect(() => {
    if (!pressed) return;
    const ownerWindow = gl.domElement.ownerDocument.defaultView;
    if (!ownerWindow) return;
    const release = () => onPress(false);
    ownerWindow.addEventListener('pointerup', release);
    return () => {
      ownerWindow.removeEventListener('pointerup', release);
    };
  }, [cancel, gl, onPress, pressed]);

  useEffect(() => {
    const ownerDocument = gl.domElement.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow) return;
    const onVisibility = () => { if (ownerDocument.hidden) cancel(); };
    ownerWindow.addEventListener('pointercancel', cancel);
    ownerWindow.addEventListener('blur', cancel);
    ownerDocument.addEventListener('visibilitychange', onVisibility);
    return () => {
      ownerWindow.removeEventListener('pointercancel', cancel);
      ownerWindow.removeEventListener('blur', cancel);
      ownerDocument.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cancel, gl]);

  // Update physical geometry before the cached shadow map compares matrices.
  useFrame(() => { if (active.current) apply(performance.now()); }, -1);
  return { visual, onPress, onAccepted, pressed, cancel };
}
