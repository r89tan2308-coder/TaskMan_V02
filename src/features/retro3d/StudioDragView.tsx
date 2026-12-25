import { useThree } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { OrthographicCamera } from 'three';
import { StudioTouchScroll, studioTouchScrollTop } from './studioTouchScroll';
import {
  fitStudioViewEnvelope,
  createStudioDragInteraction,
  studioViewPosition
} from './studioView';

export { createStudioDragInteraction } from './studioView';
export type StudioDragInteraction = ReturnType<typeof createStudioDragInteraction>;
export function useStudioDragging(interaction: StudioDragInteraction) {
  return useSyncExternalStore(interaction.subscribe, interaction.getDragging, () => false);
}

/** A demand-rendered bounded camera; touch/pen orbit is deliberately opt-in. */
export function StudioDragView({ envelope, resetToken = 0, interaction, touchDragEnabled = false }: {
  envelope: { width: number; height: number };
  resetToken?: number;
  interaction: StudioDragInteraction;
  touchDragEnabled?: boolean;
}) {
  const get = useThree((state) => state.get);
  const set = useThree((state) => state.set);
  const size = useThree((state) => state.size);
  const { width, height } = envelope;
  const camera = useMemo(() => {
    const next = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100) as OrthographicCamera & { manual: boolean };
    // Fiber must not overwrite a manually fitted projection on resize.
    next.manual = true;
    return next;
  }, []);

  useLayoutEffect(() => {
    const originalCamera = get().camera;
    set({ camera });
    return () => { if (get().camera === camera) set({ camera: originalCamera }); };
  }, [camera, get, set]);

  useLayoutEffect(() => {
    const fit = fitStudioViewEnvelope({ width, height }, size.width / Math.max(1, size.height));
    camera.left = -fit.width / 2;
    camera.right = fit.width / 2;
    camera.top = fit.height / 2;
    camera.bottom = -fit.height / 2;
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    camera.position.set(...studioViewPosition(interaction.gesture.view));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    get().invalidate();
    get().events.update?.();
  }, [camera, get, height, interaction, size.height, size.width, width]);

  useLayoutEffect(() => {
    const state = get();
    const canvas = state.gl.domElement;
    const ownerWindow = canvas.ownerDocument.defaultView;
    if (!ownerWindow) return;
    const gesture = interaction.gesture;
    const touchScroll = new StudioTouchScroll();
    const scrollViewport = canvas.closest<HTMLElement>('.tm-studio-scroll');
    // Both the WebGL canvas and the projected native list are interactive.
    // Keep targeting the initial surface even if a drag leaves the cards.
    const surface = canvas.closest<HTMLElement>('.tm-studio-canvas-frame') ?? canvas;
    const taskList = (event: PointerEvent | TouchEvent) => event.target instanceof HTMLElement &&
      event.target.classList.contains('tm-studio-task-scroll') ? event.target : null;
    let activeList: HTMLElement | null = null;
    const initialCursor = canvas.style.cursor;
    const initialUserSelect = canvas.style.userSelect;
    let captureId: number | null = null;

    const diagnose = (kind: string, event?: PointerEvent) => {
      if (!import.meta.env.DEV) return;
      const host = canvas.closest<HTMLElement>('.tm-studio-runtime');
      if (!host) return;
      host.dataset.studioLastPointer = kind;
      if (event) {
        host.dataset.studioPointerType = event.pointerType;
        host.dataset.studioPointerButtons = String(event.buttons);
        host.dataset.studioPointerPrimary = String(event.isPrimary);
      }
    };

    const clearHover = () => {
      // R3F's public event handler cancels its hover map and emits pointer-out.
      get().events.handlers?.onPointerCancel?.(new PointerEvent('pointercancel'));
    };
    const syncCamera = (event?: PointerEvent) => {
      camera.position.set(...studioViewPosition(gesture.view));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      if (event) get().events.compute?.(event, get());
      else get().events.update?.();
      const host = canvas.closest<HTMLElement>('.tm-studio-runtime');
      if (host) {
        host.dataset.studioYaw = gesture.view.yaw.toFixed(2);
        host.dataset.studioPitch = gesture.view.pitch.toFixed(2);
        host.dataset.studioDragging = String(gesture.dragging);
      }
      get().invalidate();
    };
    const diagnoseDragging = () => {
      const host = canvas.closest<HTMLElement>('.tm-studio-runtime');
      if (host) host.dataset.studioDragging = String(gesture.dragging);
    };
    const release = () => {
      const id = captureId;
      captureId = null;
      const target = activeList ?? canvas;
      activeList = null;
      if (id !== null && target.hasPointerCapture(id)) target.releasePointerCapture(id);
      canvas.style.cursor = initialCursor;
      canvas.style.userSelect = initialUserSelect;
    };
    const cancel = (reason = 'reset', abandon = false) => {
      if (abandon) touchScroll.abandon();
      else touchScroll.cancel();
      if (!gesture.hasGesture && !gesture.hasTouchContacts && captureId === null) return;
      diagnose(`cancel:${reason}`);
      if (abandon) gesture.abandonPointers();
      else gesture.cancel();
      release();
      clearHover();
      diagnoseDragging();
      interaction.notify();
    };
    const cancelMultitouch = () => {
      if (!gesture.multiTouchBlocked) return;
      diagnose('cancel:multitouch');
      release();
      clearHover();
      diagnoseDragging();
      interaction.notify();
    };
    const onGlobalDown = (event: PointerEvent) => {
      if (!touchDragEnabled || interaction.getBlocked()) return;
      touchScroll.begin(event, event.target === canvas || Boolean(taskList(event)));
      gesture.trackContact(event);
      cancelMultitouch();
    };
    const onGlobalMove = (event: PointerEvent) => {
      if (!touchDragEnabled || !scrollViewport || interaction.getBlocked()) return;
      const delta = touchScroll.move(event);
      if (delta === null) return;
      // Both contacts began on this Canvas. The existing multitouch latch has
      // already canceled orbit/press; do not raycast or activate a key below.
      event.preventDefault();
      event.stopPropagation();
      if (delta !== 0) {
        const top = studioTouchScrollTop(scrollViewport.scrollTop, delta,
          scrollViewport.scrollHeight, scrollViewport.clientHeight);
        if (top !== scrollViewport.scrollTop) scrollViewport.scrollTop = top;
        diagnose('two-finger-scroll', event);
      }
    };
    const onDown = (event: PointerEvent) => {
      diagnose('down', event);
      if (gesture.hasGesture && gesture.pointerId !== event.pointerId) cancel('new-pointer');
      const list = taskList(event);
      if (gesture.begin(event, touchDragEnabled, list?.scrollTop)) activeList = list;
      if (gesture.multiTouchBlocked || (event.pointerType === 'mouse' && gesture.hasTouchContacts)) {
        cancelMultitouch();
        // Secondary contact must not reach a task's ordinary pointer handler.
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const onMove = (event: PointerEvent) => {
      if (gesture.pointerId !== event.pointerId) return;
      // Touch implementations can omit mouse-style buttons during contact.
      if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) { cancel('buttons-released'); return; }
      const wasDragging = gesture.dragging;
      if (!gesture.move(event)) return;
      if (activeList && gesture.taskScrollTop !== undefined) activeList.scrollTop = gesture.taskScrollTop;
      diagnose('drag', event);
      if (!wasDragging) {
        captureId = event.pointerId;
        try { (activeList ?? canvas).setPointerCapture(event.pointerId); } catch { captureId = null; }
        clearHover();
      }
      event.preventDefault();
      canvas.style.userSelect = 'none';
      if (event.pointerType === 'mouse') canvas.style.cursor = 'grabbing';
      // Native capture executes before Fiber's pointer-move raycast.
      diagnoseDragging();
      interaction.notify();
      get().events.compute?.(event, get());
    };
    const onUp = (event: PointerEvent) => {
      touchScroll.end(event.pointerId);
      const ownsGesture = gesture.pointerId === event.pointerId;
      if (!ownsGesture) {
        // This also drains canceled/non-primary contacts before allowing a new
        // one-finger gesture. It does not promote a still-down second finger.
        gesture.end(event.pointerId);
        return;
      }
      diagnose('up', event);
      // Include the release position even if a final pointermove was coalesced.
      gesture.move(event);
      if (activeList && gesture.taskScrollTop !== undefined) activeList.scrollTop = gesture.taskScrollTop;
      const dragged = gesture.end(event.pointerId);
      release();
      diagnoseDragging();
      interaction.notify();
      if (dragged) {
        clearHover();
        get().events.compute?.(event, get());
        get().events.update?.();
      }
    };
    const onCancel = (event: PointerEvent) => {
      touchScroll.cancel();
      touchScroll.end(event.pointerId);
      if (gesture.pointerId === event.pointerId || gesture.hasTouchContacts ||
        (event.isPrimary && event.pointerType !== 'mouse' && (event.target === canvas || taskList(event)))) {
        gesture.cancel(true);
        gesture.end(event.pointerId);
        release();
        clearHover();
        diagnose('cancel:pointercancel', event);
        diagnoseDragging();
        interaction.notify();
      }
    };
    const onLostCapture = (event: PointerEvent) => { if (gesture.pointerId === event.pointerId) cancel('lostcapture'); };
    const onTouchEnd = (event: TouchEvent) => {
      // The 3D controls already activated on pointerup. A compatibility click
      // at these coordinates can select an option in the newly opened panel.
      if (event.cancelable && (event.target === canvas || taskList(event))) event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      if (!gesture.suppressClick()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const onVisibility = () => { if (canvas.ownerDocument.hidden) cancel('hidden', true); };
    const onBlur = () => cancel('blur', true);
    const unsubscribeCancel = interaction.onCancel(cancel);
    const unsubscribeView = interaction.subscribeView(() => syncCamera());

    surface.addEventListener('pointerdown', onDown, true);
    surface.addEventListener('pointermove', onMove, { capture: true, passive: false });
    surface.addEventListener('lostpointercapture', onLostCapture, true);
    surface.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    surface.addEventListener('click', onClick, true);
    surface.addEventListener('dblclick', onClick, true);
    if (touchDragEnabled) {
      ownerWindow.addEventListener('pointerdown', onGlobalDown, true);
      ownerWindow.addEventListener('pointermove', onGlobalMove, { capture: true, passive: false });
    }
    ownerWindow.addEventListener('pointerup', onUp, true);
    ownerWindow.addEventListener('pointercancel', onCancel, true);
    ownerWindow.addEventListener('blur', onBlur);
    canvas.ownerDocument.addEventListener('visibilitychange', onVisibility);
    syncCamera();
    return () => {
      unsubscribeCancel();
      unsubscribeView();
      surface.removeEventListener('pointerdown', onDown, true);
      surface.removeEventListener('pointermove', onMove, true);
      surface.removeEventListener('lostpointercapture', onLostCapture, true);
      surface.removeEventListener('touchend', onTouchEnd, true);
      surface.removeEventListener('click', onClick, true);
      surface.removeEventListener('dblclick', onClick, true);
      if (touchDragEnabled) {
        ownerWindow.removeEventListener('pointerdown', onGlobalDown, true);
        ownerWindow.removeEventListener('pointermove', onGlobalMove, true);
      }
      ownerWindow.removeEventListener('pointerup', onUp, true);
      ownerWindow.removeEventListener('pointercancel', onCancel, true);
      ownerWindow.removeEventListener('blur', onBlur);
      canvas.ownerDocument.removeEventListener('visibilitychange', onVisibility);
      gesture.abandonPointers();
      touchScroll.abandon();
      release();
      interaction.notify();
    };
  }, [camera, get, interaction, touchDragEnabled]);

  useLayoutEffect(() => {
    // Reset can also be requested by the keyboard while a pointer is captured.
    interaction.resetView();
    const host = get().gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
    if (host) { host.dataset.studioYaw = '0'; host.dataset.studioPitch = '0'; host.dataset.studioDragging = 'false'; }
  }, [camera, get, interaction, resetToken]);
  return null;
}
