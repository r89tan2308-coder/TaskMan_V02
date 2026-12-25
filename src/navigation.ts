import { createContext, type MutableRefObject } from 'react';
import type { ProgressTab } from './pages/ProgressPage';

const routes = [
  'today', 'projects', 'progress', 'calendar', 'ledger',
  'log', 'notes', 'settings', 'manual', 'tetris'
] as const;

export type AppRoute = typeof routes[number];
export type SearchTarget = {
  kind: 'note' | 'skill' | 'characteristic' | 'segment';
  id: string;
};

export type AppLocation = {
  route: AppRoute;
  tab?: ProgressTab;
  target?: SearchTarget;
};

export const isProgressTab = (value: unknown): value is ProgressTab =>
  value === 'skills' || value === 'shop' || value === 'analytics';

export const formatRoute = ({ route, tab }: AppLocation) =>
  route === 'progress' && tab ? `#/progress/${tab}` : `#/${route}`;

// Keep local record IDs and search text out of shareable URLs.
export function parseRoute(hash: string, target?: SearchTarget): AppLocation {
  const [page, section] = hash.replace(/^#\/?/, '').split('/');
  const route = routes.find(value => value === page) ?? 'today';
  const tab = route === 'progress' && isProgressTab(section) ? section : undefined;
  const validTarget = typeof target?.id === 'string' && target.id && (
    (route === 'notes' && target.kind === 'note') ||
    (tab === 'skills' && ['skill', 'characteristic', 'segment'].includes(target.kind))
  );
  return { route, tab, target: validTarget ? target : undefined };
}

export const readLocation = () => parseRoute(window.location.hash, window.history.state?.searchTarget);

export type LeaveCheck = () => boolean | Promise<boolean>;
export const NavigationGuard = createContext<MutableRefObject<LeaveCheck | null> | null>(null);
export const historyPosition = () => Number.isSafeInteger(window.history.state?.taskmanPosition)
  ? window.history.state.taskmanPosition as number : 0;

// A single browser traversal can trigger both popstate and hashchange. Ask only once.
export function watchLocation(onVisit: (location: AppLocation) => void, guard: { current: LeaveCheck | null }) {
  const source = window.location.href;
  const position = historyPosition();
  const state = window.history.state;
  let checking = false;
  const restore = async () => {
    if (checking) return;
    if (guard.current && window.location.href !== source) {
      checking = true;
      const leave = await guard.current();
      checking = false;
      if (!leave) {
        // Return to the existing entry without losing Forward or adding an extra Back step.
        const delta = position - historyPosition();
        if (delta) window.history.go(delta);
        else if (window.location.href !== source) window.history.replaceState(state, '', source);
        return;
      }
    }
    onVisit(readLocation());
  };
  window.addEventListener('popstate', restore);
  window.addEventListener('hashchange', restore);
  return () => {
    window.removeEventListener('popstate', restore);
    window.removeEventListener('hashchange', restore);
  };
}

export function focusSearchResult(node: HTMLElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'center' });
}
