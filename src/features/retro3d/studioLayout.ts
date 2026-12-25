import type { Retro3DRoute } from './types';
import { studioViewEnvelope } from './studioView';

/** Matches the main application's navigation, including keyboard navigation. */
export const STUDIO_ROUTES: readonly Retro3DRoute[] = ['today', 'settings', 'progress', 'projects', 'calendar', 'notes'];
export type StudioLayoutMode = 'stacked' | 'tablet' | 'desk';

export function studioLayoutForWidth(containerWidth: number, availableHeight = 800) {
  const width = Number.isFinite(containerWidth) ? Math.max(280, containerWidth) : 1200;
  const height = Number.isFinite(availableHeight) ? Math.max(240, availableHeight) : 800;
  // An unfolded phone is a compact two-column instrument, not a 480px phone
  // centered in a tablet. Its own geometry preserves readable 44px targets.
  const mode: StudioLayoutMode = width < 640 ? 'stacked' : width < 1100 ? 'tablet' : 'desk';
  const narrow = mode === 'stacked';
  const tablet = mode === 'tablet';
  const worldWidth = narrow ? 6.6 : tablet ? 12.8 : 17;
  const worldHeight = narrow ? 15.7 : tablet ? 11.7 : 10.5;
  // Fit the real layers through the complete orbit. Short windows scroll;
  // their height never reduces the width available to the controls.
  const envelope = studioSceneEnvelope(worldWidth, worldHeight, narrow, tablet, width);
  const canvasWidth = width;
  return {
    mode,
    narrow,
    tablet,
    compact: !narrow && height < 560,
    worldWidth,
    worldHeight,
    envelope,
    canvasWidth,
    canvasHeight: canvasWidth * envelope.height / envelope.width
  };
}

export function studioHitSize(size: number, pixelsPerUnit: number) {
  return Math.max(size, 44 / Math.max(1, pixelsPerUnit));
}

/** Reserve both 44px action slots before allocating readable title space.
 * The extra gap also separates their raised hit planes at the maximum yaw. */
export function studioTaskCardSlots(width: number, pixelsPerUnit: number) {
  const actionHitWidth = studioHitSize(0.76, pixelsPerUnit);
  const completeX = -width / 2 + 0.45;
  const menuX = width / 2 - 0.45;
  const bodyLeft = completeX + actionHitWidth / 2 + 0.22;
  const bodyRight = menuX - actionHitWidth / 2 - 0.22;
  return { completeX, menuX, actionHitWidth, bodyX: (bodyLeft + bodyRight) / 2,
    bodyWidth: Math.max(0.1, bodyRight - bodyLeft) };
}

export function studioTaskGrid(narrow: boolean, tablet = false) {
  return narrow
    ? { pageSize: 3, titleY: 2.75, queueY: 1.67, sectionY: 0.59, rowStartY: -0.48, rowGap: 1.12, rowHeight: 0.98, paginationY: -3.82 }
    : tablet ? { pageSize: 3, titleY: 3.55, queueY: 2.25, sectionY: 1.05, rowStartY: -0.20, rowGap: 1.40, rowHeight: 1.20, paginationY: -4.30 }
    : { pageSize: 4, titleY: 3.02, queueY: 1.95, sectionY: 0.88, rowStartY: -0.18, rowGap: 1.08, rowHeight: 0.87, paginationY: -4.46 };
}

/** Shared with the actual modules so boundary tests cover rendered geometry. */
export function studioSceneMetrics(narrow: boolean, tablet = false) {
  return {
    bay: narrow ? { x: 0, y: -0.48, width: 5.98, height: 7.56 }
      : tablet ? { x: -2.03, y: -0.50, width: 7.90, height: 9.10 }
      : { x: -2.50, y: -0.65, width: 10.14, height: 8.40 },
    rowWidth: narrow ? 5.48 : tablet ? 7.35 : 9.48,
    day: narrow ? { x: 0, y: 4.65, width: 5.98, height: 2.22 }
      : tablet ? { x: 4.05, y: 1.80, width: 3.75, height: 4.50 }
      : { x: 5.16, y: 0.85, width: 4.50, height: 4.90 },
    dial: narrow ? { x: -1.89, y: 4.65, diameter: 1.74 }
      : tablet ? { x: 4.05, y: 1.95, diameter: 2.30 }
      : { x: 5.16, y: 1.15, diameter: 2.42 },
    reward: narrow ? { x: 0, y: -5.69, width: 5.98, height: 2.48 }
      : tablet ? { x: 4.05, y: -2.45, width: 3.75, height: 3.20 }
      : { x: 5.16, y: -3.0, width: 4.50, height: 2.34 }
  };
}

/** Fixed orbit bounds for the rendered chassis, keys and raised task controls.
 * Keep shallow outer edges separate from the deeper, inset task controls:
 * one enclosing volume invents raised corners that the scene never renders.
 * The old wider fit provides a conservative 44px reserve at this CSS width;
 * the tighter fit can only make those world-space hit regions smaller. */
export function studioSceneEnvelope(worldWidth: number, worldHeight: number, narrow: boolean, tablet = false,
  containerWidth = narrow ? 280 : tablet ? 640 : 1100) {
  const oldEnvelope = studioViewEnvelope(worldWidth, worldHeight);
  const pixelsPerUnit = Math.max(280, Number.isFinite(containerWidth) ? containerWidth : 280) / oldEnvelope.width;
  const { bay, day, reward, dial, rowWidth } = studioSceneMetrics(narrow, tablet);
  const grid = studioTaskGrid(narrow, tablet);
  const envelopes = [studioViewEnvelope(worldWidth - 0.44, worldHeight - 0.42, 1.52)];
  const include = (x: number, y: number, halfWidth: number, halfHeight: number, radiusZ: number) => {
    envelopes.push(studioViewEnvelope(2 * (Math.abs(x) + halfWidth), 2 * (Math.abs(y) + halfHeight), 2 * radiusZ));
  };
  // Panel depth is [-0.28, 0.22]. Include the visible contact-shadow fade
  // and antialiasing, not its larger, fully transparent supporting plane.
  for (const panel of [bay, day, reward]) {
    include(panel.x, panel.y, panel.width / 2 + 0.155, panel.height / 2 + 0.165, 0.28);
  }
  const key = (x: number, y: number, width: number, height: number) => {
    // Key hit planes are at z=.50+.33. The fixed backing and pressed cap
    // also extend slightly beyond the nominal height and width.
    include(x, y, Math.max(studioHitSize(Math.max(width, 0.76), pixelsPerUnit) / 2, width / 2 + 0.0125),
      Math.max(studioHitSize(Math.max(height, 0.70), pixelsPerUnit) / 2, height / 2 + 0.0825), 0.83);
    include(x, y, width / 2 + 0.145, height / 2 + 0.185, 0.229);
  };
  for (let index = 0; index < STUDIO_ROUTES.length; index += 1) {
    key(narrow ? (index % 3 - 1) * 1.95 : tablet ? (index - 2.5) * 1.94 : -3.92 + index * 1.80,
      narrow ? 7.17 - Math.floor(index / 3) * 1.07 : tablet ? 4.98 : 4.20,
      narrow || tablet ? 1.80 : 1.60, 0.61);
  }
  key(narrow ? 1.10 : tablet ? -0.25 : 0.35, grid.titleY + 0.05, narrow ? 1.48 : tablet ? 1.85 : 2.10, 0.68);
  key(narrow ? 2.51 : tablet ? 1.43 : 2.20, grid.titleY + 0.05, 0.64, 0.68);
  for (let index = 0; index < 4; index += 1) {
    key(bay.x + (index - 1.5) * (narrow ? 1.40 : tablet ? 1.90 : 2.43), grid.queueY,
      narrow ? 1.32 : tablet ? 1.80 : 2.31, 0.60);
  }
  key(bay.x - (narrow ? 1.45 : tablet ? 2.05 : 3.05), grid.sectionY, narrow ? 2.60 : tablet ? 3.45 : 3.50, 0.55);
  key(bay.x + (narrow ? 1.50 : tablet ? 2.50 : 3.50), grid.sectionY, narrow ? 2.35 : tablet ? 2.60 : 2.48, 0.45);
  key(bay.x + (narrow ? 1.35 : tablet ? 2.04 : 2.8), grid.paginationY, 0.66, 0.47);
  key(bay.x + (narrow ? 2.50 : tablet ? 3.36 : 4.12), grid.paginationY, 0.66, 0.47);
  key(reward.x, narrow ? -6.51 : tablet ? -3.30 : -3.68, reward.width - 0.75, 0.49);
  if (narrow || tablet) key(narrow ? 0 : reward.x, narrow ? -7.34 : -4.80, narrow ? 5.84 : 3.60, 0.64);

  include(dial.x, dial.y, dial.diameter / 2, dial.diameter / 2, 0.92);
  // A row's nested menu/undo key reaches z=.46+.50+.33=1.29.
  // These deep controls are confined to the task bay, far from the rim.
  const actionHalfWidth = studioHitSize(0.76, pixelsPerUnit) / 2;
  for (let index = 0; index < grid.pageSize; index += 1) {
    include(bay.x, grid.rowStartY - index * grid.rowGap,
      Math.max(rowWidth / 2, rowWidth / 2 - 0.45 + actionHalfWidth),
      Math.max(grid.rowHeight / 2 + 0.04, studioHitSize(0.70, pixelsPerUnit) / 2), 1.29);
  }
  return { width: Math.max(...envelopes.map((envelope) => envelope.width)),
    height: Math.max(...envelopes.map((envelope) => envelope.height)) };
}

/** Project a separate native scroll surface over just the rows. The center is
 * in scene units, while the DOM dimensions and scroll increments are pixels. */
export function studioTaskScroll(layout: ReturnType<typeof studioLayoutForWidth>) {
  const { narrow, tablet, canvasWidth, envelope } = layout;
  const { pageSize, rowGap, rowStartY } = studioTaskGrid(narrow, tablet);
  const { bay, rowWidth } = studioSceneMetrics(narrow, tablet);
  const unit = canvasWidth / envelope.width;
  return {
    x: bay.x, y: rowStartY - (pageSize - 1) * rowGap / 2,
    width: rowWidth * unit, height: pageSize * rowGap * unit,
    step: Math.round(rowGap * unit), pageSize
  };
}

/** The renderer reads the continuous position. React only needs a new
 * snapshot when a card enters or leaves the visible range. */
export function createStudioTaskMotion() {
  let position = 0;
  let rangeOffset = 0;
  const listeners = new Set<() => void>();
  return {
    get position() { return position; },
    getRangeOffset: () => rangeOffset,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    move(next: number) {
      if (next === position) return;
      if (Math.floor(next) !== Math.floor(position) || Math.ceil(next) !== Math.ceil(position)) {
        rangeOffset = next;
      }
      position = next;
      listeners.forEach(listener => listener());
    }
  };
}

/** Use the same geometry for the first render and subsequent scroll frames. */
export function studioTaskRowPose(index: number, position: number, pageSize: number) {
  // A card may leave the viewport one frame before React unmounts it.
  const top = Math.min(pageSize, Math.max(0, index - position));
  const bottom = Math.max(0, Math.min(pageSize, index - position + 1));
  return { slot: (top + bottom - 1) / 2, scale: bottom - top };
}

/** Mount at most one extra card while moving. The two edge cards roll into
 * their own slots, keeping labels and hit areas inside the recess together. */
export function studioTaskWindow(count: number, offset: number, pageSize: number) {
  const last = Math.max(0, count - pageSize);
  const position = Math.min(last, Math.max(0, Number.isFinite(offset) ? offset : 0));
  const start = Math.floor(position);
  const end = Math.min(count, Math.ceil(position) + pageSize);
  const rows = Array.from({ length: end - start }, (_, i) => {
    const index = start + i;
    return { index, ...studioTaskRowPose(index, position, pageSize) };
  });
  return { start, end, rows, last, position };
}

export interface StudioPointer {
  x: number;
  y: number;
}

/** Use the CSS rectangle, independent of drawing-buffer DPR, scroll and browser zoom. */
export function canvasPointer(
  clientX: number,
  clientY: number,
  bounds: { left: number; top: number; width: number; height: number }
): StudioPointer {
  return {
    x: ((clientX - bounds.left) / Math.max(1, bounds.width)) * 2 - 1,
    y: -((clientY - bounds.top) / Math.max(1, bounds.height)) * 2 + 1
  };
}

/** A portrait scroll gesture must not activate the task completion key on release. */
export function isStudioClick(
  start: StudioPointer | null,
  end: StudioPointer,
  maxTravel = 8
) {
  return start !== null && Math.hypot(end.x - start.x, end.y - start.y) <= maxTravel;
}
