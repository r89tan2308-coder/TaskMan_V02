import { useEffect, useRef, useState, type RefObject } from 'react';
import type { StudioDragInteraction } from './StudioDragView';
import { StudioDeviceTilt } from './studioDeviceTilt';
import { studioTiltAccess, type StudioTiltPermissionHost, type StudioTiltRuntimeStatus } from './studioTiltPermission';

export type StudioTiltStatus = StudioTiltRuntimeStatus;

/** Permission and saved choices belong to the app-level Settings provider.
 * A scene remount only attaches listeners after it receives an existing grant. */
export function useStudioDeviceTilt(interaction: StudioDragInteraction, hostRef: RefObject<HTMLElement>, ready: boolean, {
  enabled: requestedEnabled = false, onStatusChange, retryToken = 0
}: { enabled?: boolean; onStatusChange?: (status: StudioTiltRuntimeStatus) => void; retryToken?: number } = {}) {
  const access = typeof window === 'undefined' ? 'unsupported' : studioTiltAccess(window as unknown as StudioTiltPermissionHost);
  const [status, setStatus] = useState<StudioTiltStatus>('idle');
  const enabled = requestedEnabled && ready && access === 'available';
  const statusReporter = useRef(onStatusChange);
  statusReporter.current = onStatusChange;
  const controller = useRef(new StudioDeviceTilt());
  useEffect(() => { statusReporter.current?.(status); }, [status]);
  useEffect(() => () => { statusReporter.current?.('idle'); }, []);
  useEffect(() => { if (!enabled) { controller.current.recalibrate(); setStatus('idle'); } }, [enabled]);

  useEffect(() => {
    if (!enabled || !ready) return;
    const control = controller.current;
    const contacts = new Set<number>();
    const touches = new Set<number>();
    let listening = false;
    let active = false;
    let waitingTimer: number | undefined;
    let focused = true;
    let suspended = false;
    const clearWait = () => { window.clearTimeout(waitingTimer); waitingTimer = undefined; };
    const recalibrate = () => control.recalibrate();
    const sample = (event: DeviceOrientationEvent) => {
      if (document.hidden || !focused || suspended) return;
      if (event.beta === null || event.gamma === null || !Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
      if (!active) { active = true; clearWait(); setStatus('active'); }
      if (contacts.size > 0 || touches.size > 0 || interaction.getBlocked() ||
        interaction.gesture.hasGesture || interaction.gesture.hasTouchContacts) {
        recalibrate();
        return;
      }
      const legacyAngle = (window as unknown as { orientation?: number }).orientation;
      const view = control.update({ beta: event.beta, gamma: event.gamma,
        screenAngle: window.screen.orientation?.angle ?? legacyAngle ?? 0 }, interaction.getView(), performance.now());
      if (view) interaction.applyExternalView(view);
    };
    const pause = () => {
      window.removeEventListener('deviceorientation', sample);
      listening = false;
      active = false;
      clearWait();
      contacts.clear();
      touches.clear();
      recalibrate();
    };
    const resume = () => {
      if (document.hidden || !focused || suspended || listening) return;
      recalibrate();
      listening = true;
      setStatus('calibrating');
      window.addEventListener('deviceorientation', sample);
      waitingTimer = window.setTimeout(() => {
        // A delayed Android sensor may still start delivering. Report the
        // missing signal without removing its only recovery path or polling.
        waitingTimer = undefined;
        setStatus('no-sensor');
      }, 6500);
    };
    const onVisibility = () => {
      if (document.hidden) pause();
      else {
        // Chrome/PWA can return to visible without a matching window focus.
        focused = true;
        resume();
      }
    };
    const onBlur = () => { focused = false; pause(); };
    const onFocus = () => { focused = true; resume(); };
    const onSuspend = () => { suspended = true; pause(); };
    const onResume = () => { suspended = false; focused = true; resume(); };
    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !hostRef.current?.contains(event.target)) return;
      contacts.add(event.pointerId);
      recalibrate();
    };
    const onUp = (event: PointerEvent) => {
      if (contacts.delete(event.pointerId)) recalibrate();
    };
    // Native scrolling cancels PointerEvents before the finger lifts. Passive
    // TouchEvents keep tilt paused for the remainder of that scroll gesture.
    const onTouchStart = (event: TouchEvent) => {
      for (const touch of Array.from(event.changedTouches)) {
        if (touch.target instanceof Node && hostRef.current?.contains(touch.target)) touches.add(touch.identifier);
      }
      if (touches.size) recalibrate();
    };
    const onTouchEnd = (event: TouchEvent) => {
      for (const touch of Array.from(event.changedTouches)) touches.delete(touch.identifier);
      recalibrate();
    };
    const reset = interaction.onViewReset(recalibrate);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('freeze', onSuspend);
    document.addEventListener('resume', onResume);
    window.addEventListener('pagehide', onSuspend);
    window.addEventListener('pageshow', onResume);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });
    window.screen.orientation?.addEventListener('change', recalibrate);
    resume();
    return () => {
      pause();
      reset();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('freeze', onSuspend);
      document.removeEventListener('resume', onResume);
      window.removeEventListener('pagehide', onSuspend);
      window.removeEventListener('pageshow', onResume);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchEnd, true);
      window.screen.orientation?.removeEventListener('change', recalibrate);
    };
  }, [enabled, hostRef, interaction, ready, retryToken]);

  return { access, status, enabled: enabled && status !== 'no-sensor' };
}
