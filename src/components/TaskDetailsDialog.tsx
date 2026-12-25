import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from './useModalFocus';
import { useTaskEditorViewport } from './useTaskEditorViewport';

/** Reuses the live native task details; the scene remains mounted underneath. */
export function TaskDetailsDialog({ title, closeLabel, themeClassName, onClose, children }: {
  title: string; closeLabel: string; themeClassName: string; onClose: () => void; children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const overlayRef = useTaskEditorViewport(true);
  useModalFocus(dialogRef, true, onClose);
  return createPortal(
    <div ref={overlayRef} className={`tm-task-details-overlay ${themeClassName}`} role="presentation"
      onPointerDown={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="tm-task-details-dialog tm-panel">
        <header className="tm-task-details-dialog-header">
          <h2 id={titleId} className="tm-title">{title}</h2>
          <button type="button" className="tm-button tm-button-ghost" data-modal-initial-focus onClick={onClose}>
            {closeLabel}
          </button>
        </header>
        <div className="tm-task-details-dialog-body tm-editor-body">{children}</div>
      </section>
    </div>, document.body
  );
}
