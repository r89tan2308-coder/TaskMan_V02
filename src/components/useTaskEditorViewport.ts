import { useEffect, useRef } from 'react';

/** Fit Studio's editor to the visible area without moving the scene underneath. */
export function useTaskEditorViewport(active: boolean) {
  const overlayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const overlay = overlayRef.current;
    const viewport = window.visualViewport;
    if (!active || !overlay || !viewport) return;

    let frame = 0;
    const sync = () => {
      frame = 0;
      overlay.style.setProperty('--tm-task-editor-visible-height', `${viewport.height}px`);
      overlay.style.setProperty('--tm-task-editor-visible-top', `${viewport.offsetTop}px`);
      const body = overlay.querySelector<HTMLElement>('.tm-editor-body');
      const focused = document.activeElement;
      if (!body || !(focused instanceof HTMLElement) || !body.contains(focused)) return;
      // A nested confirmation keeps its own focus and scroll through useModalFocus.
      if (focused.closest('[inert]')) return;
      const field = focused.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      if (field.height >= bounds.height - 16 || field.top < bounds.top + 8) {
        body.scrollTop += field.top - bounds.top - 8;
      } else if (field.bottom > bounds.bottom - 8) {
        body.scrollTop += field.bottom - bounds.bottom + 8;
      }
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(sync);
    };
    sync();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    // Switching fields with an already-open keyboard may not resize the viewport.
    overlay.addEventListener('focusin', schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      overlay.removeEventListener('focusin', schedule);
      overlay.style.removeProperty('--tm-task-editor-visible-height');
      overlay.style.removeProperty('--tm-task-editor-visible-top');
    };
  }, [active]);
  return overlayRef;
}
