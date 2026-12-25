import { useEffect, useRef, type RefObject } from 'react';

type ModalScope = { element: HTMLElement };
const modalScopes: ModalScope[] = [];
const isolatedElements = new Map<HTMLElement, boolean>();

const topModal = () => modalScopes[modalScopes.length - 1];

const updateIsolation = () => {
  for (const [element, wasInert] of isolatedElements) element.inert = wasInert;
  isolatedElements.clear();

  let branch = topModal()?.element;
  while (branch?.parentElement) {
    for (const sibling of branch.parentElement.children) {
      if (!(sibling instanceof HTMLElement) || sibling === branch) continue;
      isolatedElements.set(sibling, sibling.inert);
      sibling.inert = true;
    }
    if (branch.parentElement === document.body) break;
    branch = branch.parentElement;
  }
};

const focusableElements = (element: HTMLElement) =>
  Array.from(element.querySelectorAll<HTMLElement>(
    'button, input, select, textarea, a[href], [tabindex]'
  )).filter((candidate) =>
    candidate.tabIndex >= 0 &&
    !candidate.matches(':disabled') &&
    !candidate.closest('[inert]') &&
    candidate.getClientRects().length > 0 &&
    getComputedStyle(candidate).visibility !== 'hidden'
  );

const focusInside = (element: HTMLElement) => {
  const candidates = focusableElements(element);
  const preferred = candidates.find((candidate) => candidate.hasAttribute('data-modal-initial-focus'));
  (preferred ?? candidates[0] ?? element).focus({ preventScroll: true });
};

/** Keep nested dialogs isolated, and restore the previous modal/focus on close. */
export function useModalFocus(
  dialogRef: RefObject<HTMLElement>,
  active: boolean,
  onEscape: () => void,
  dialogKey?: number
) {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    const element = dialogRef.current;
    if (!active || !element) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scope = { element };
    modalScopes.push(scope);
    updateIsolation();
    focusInside(element);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (topModal() !== scope) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        escapeRef.current();
      }
      if (event.key !== 'Tab') return;
      const candidates = focusableElements(element);
      const first = candidates[0];
      const last = candidates[candidates.length - 1];
      if (!first) {
        event.preventDefault();
        element.focus();
      } else if (!element.contains(document.activeElement) ||
        (event.shiftKey && (document.activeElement === first || document.activeElement === element))) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const handleFocus = (event: FocusEvent) => {
      if (topModal() === scope && !element.contains(event.target as Node)) focusInside(element);
    };
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', handleFocus, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', handleFocus, true);
      modalScopes.splice(modalScopes.indexOf(scope), 1);
      updateIsolation();
      if (previousFocus?.isConnected && !previousFocus.closest('[inert]')) {
        previousFocus.focus({ preventScroll: true });
      } else if (topModal()) {
        focusInside(topModal().element);
      }
    };
  }, [active, dialogRef, dialogKey]);
}
