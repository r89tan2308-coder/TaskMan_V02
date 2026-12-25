import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from './useModalFocus';
import type { TaskMoveTargets } from '../logic/taskReorder';
import { fitTaskActionMenu, taskMenuItems, type TaskMenuAction, type TaskMenuCopy } from './taskActionMenuModel';

export function TaskActionMenu({ anchor, label, copy, busy, deleting, showPenaltyAction, moveTargets, themeClassName, onClose, onAction }: {
  anchor: HTMLElement | { clientX: number; clientY: number };
  label: string;
  copy: TaskMenuCopy;
  busy: boolean;
  deleting: boolean;
  showPenaltyAction: boolean;
  moveTargets?: TaskMoveTargets;
  themeClassName: string;
  onClose: () => void;
  onAction: (action: TaskMenuAction) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const pressedInMenu = useRef(false);
  const [position, setPosition] = useState<ReturnType<typeof fitTaskActionMenu> | null>(null);
  useModalFocus(menuRef, Boolean(position), onClose);
  useLayoutEffect(() => {
    const update = () => {
      const viewport = window.visualViewport;
      const rect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : {
        left: anchor.clientX, right: anchor.clientX, top: anchor.clientY, bottom: anchor.clientY
      };
      const next = fitTaskActionMenu(rect, {
        left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight
      }, menuRef.current?.scrollHeight);
      setPosition((previous) => previous && previous.left === next.left && previous.top === next.top
        && previous.width === next.width && previous.maxHeight === next.maxHeight ? previous : next);
    };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (menuRef.current) observer?.observe(menuRef.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  }, [anchor]);
  return createPortal(
    <div className="tm-task-menu-overlay" role="presentation"
      onPointerDownCapture={(event) => {
        pressedInMenu.current = true;
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      onPointerCancelCapture={() => { pressedInMenu.current = false; }}
      onClickCapture={(event) => {
        // Studio opens on pointerup. A touch compatibility click can land on
        // the newly mounted overlay or an item, even though the tap began on the canvas.
        if (event.detail > 0 && !pressedInMenu.current) {
          event.preventDefault();
          event.stopPropagation();
        }
        pressedInMenu.current = false;
      }}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
      <div ref={menuRef} className={`tm-task-overflow-menu ${themeClassName}`} role="menu" aria-label={label}
        tabIndex={-1} style={position ?? { visibility: 'hidden' }}
        onKeyDown={(event) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
          if (!buttons.length) return;
          event.preventDefault();
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
            : current < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons[index].focus();
        }}>
        {taskMenuItems(copy, { busy, deleting, showPenaltyAction, moveTargets }).map((item) => (
          <button key={item.id} type="button" role="menuitem" disabled={item.disabled}
            className={`tm-task-overflow-item${item.danger ? ' tm-task-overflow-item-danger' : ''}`}
            onClick={() => { onClose(); onAction(item.id); }}>{item.label}</button>
        ))}
      </div>
    </div>, document.body
  );
}
