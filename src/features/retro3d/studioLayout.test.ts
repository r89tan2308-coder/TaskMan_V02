import { describe, expect, it } from 'vitest';
import {
  canvasPointer, createStudioTaskMotion, isStudioClick, STUDIO_ROUTES, studioHitSize, studioLayoutForWidth,
  studioTaskGrid, studioSceneMetrics, studioTaskCardSlots, studioTaskRowPose, studioTaskScroll, studioTaskWindow
} from './studioLayout';
import { OrthographicCamera, Vector3 } from 'three';
import { fitStudioViewEnvelope, studioViewPosition } from './studioView';

describe('Studio responsive projection', () => {
  const cases = [
    [320, 700], [343, 748], [390, 844], [480, 800], [639, 900],
    [640, 900], [690, 829], [720, 960], [768, 1024], [800, 900],
    [844, 390], [854, 320], [899, 900], [900, 1200], [979, 619],
    [1099, 900], [1100, 800], [1280, 720], [1920, 900], [2560, 1440]
  ];

  it.each(cases)('uses the full measured width and the complete orbit aspect at %i × %i', (width, height) => {
    const layout = studioLayoutForWidth(width, height);
    const envelope = layout.envelope;
    expect(layout.canvasWidth).toBe(width);
    expect(layout.canvasWidth / layout.canvasHeight).toBeCloseTo(envelope.width / envelope.height, 10);
    const fit = fitStudioViewEnvelope(envelope, layout.canvasWidth / layout.canvasHeight);
    expect(fit.width).toBeCloseTo(envelope.width, 10);
    // The chassis fills the viewport while its complete orbit stays available.
    expect((layout.worldWidth - 0.44) / fit.width).toBeGreaterThan(0.95);
  });

  it.each([[640, 900], [690, 829], [720, 960], [768, 1024], [800, 900], [844, 390], [900, 1200], [979, 619]])(
    'gives unfolded/tablet %i × %i a dedicated two-column layout', (width, height) => {
      const layout = studioLayoutForWidth(width, height);
      expect(layout).toMatchObject({ mode: 'tablet', narrow: false, tablet: true });
      expect(studioTaskGrid(layout.narrow, layout.tablet).pageSize).toBe(3);
      expect(layout.canvasHeight).toBeLessThan(1100);
      expect(layout.worldWidth).toBeLessThan(17);
    }
  );

  it('changes geometry at width boundaries without an orientation/aspect dead zone', () => {
    expect(studioLayoutForWidth(639, 320).mode).toBe('stacked');
    expect(studioLayoutForWidth(640, 1300).mode).toBe('tablet');
    expect(studioLayoutForWidth(1099, 320).mode).toBe('tablet');
    expect(studioLayoutForWidth(1100, 1500).mode).toBe('desk');
    expect(studioTaskGrid(false).pageSize).toBe(4);
  });

  it('keeps a narrow embedded panel narrow independently of screen width', () => {
    expect(studioLayoutForWidth(390, 900)).toMatchObject({ mode: 'stacked', canvasWidth: 390 });
    expect(studioLayoutForWidth(1920, 900)).toMatchObject({ mode: 'desk', canvasWidth: 1920 });
  });

  it('uses short-window height only for compact scrolling, never to shrink usable width', () => {
    expect(studioLayoutForWidth(844, 320)).toMatchObject({ narrow: false, tablet: true, compact: true, canvasWidth: 844 });
    expect(studioLayoutForWidth(1280, 320).canvasWidth).toBe(1280);
    expect(studioLayoutForWidth(1280, 320).canvasHeight).toBe(studioLayoutForWidth(1280, 1200).canvasHeight);
  });

  it.each(cases)('keeps 44px targets and separated task/action rows at %i × %i', (width, height) => {
    const layout = studioLayoutForWidth(width, height);
    const grid = studioTaskGrid(layout.narrow, layout.tablet);
    const fit = fitStudioViewEnvelope(layout.envelope, layout.canvasWidth / layout.canvasHeight);
    const unit = layout.canvasWidth / fit.width;
    for (const size of [0.45, 0.64, 0.68, grid.rowHeight]) {
      expect(studioHitSize(size, unit) * unit).toBeGreaterThanOrEqual(44 - 1e-10);
    }
    const rows = [[grid.titleY + 0.05, 0.70], [grid.queueY, 0.70], [grid.sectionY, 0.70],
      ...Array.from({ length: grid.pageSize }, (_, index) => [grid.rowStartY - index * grid.rowGap, grid.rowHeight]),
      [grid.paginationY, 0.70]];
    for (let index = 1; index < rows.length; index += 1) {
      const [previousY, previousHeight] = rows[index - 1];
      const [nextY, nextHeight] = rows[index];
      const expandedHalfHeights = (studioHitSize(previousHeight, unit) + studioHitSize(nextHeight, unit)) / 2;
      expect(previousY - nextY).toBeGreaterThan(expandedHalfHeights);
    }
    const queueSpacing = layout.narrow ? 1.40 : layout.tablet ? 1.90 : 2.43;
    const queueWidth = layout.narrow ? 1.32 : layout.tablet ? 1.80 : 2.31;
    expect(studioHitSize(queueWidth, unit)).toBeLessThan(queueSpacing);
  });

  it.each([320, 640, 690, 900, 1100, 1920])('keeps every recess and row inside the chassis at %ipx', (width) => {
    const layout = studioLayoutForWidth(width);
    const { bay, day, reward, rowWidth } = studioSceneMetrics(layout.narrow, layout.tablet);
    const grid = studioTaskGrid(layout.narrow, layout.tablet);
    const chassisX = (layout.worldWidth - 0.44) / 2;
    const chassisY = (layout.worldHeight - 0.42) / 2;
    for (const panel of [bay, day, reward]) {
      expect(Math.abs(panel.x) + panel.width / 2).toBeLessThan(chassisX);
      expect(Math.abs(panel.y) + panel.height / 2).toBeLessThan(chassisY);
    }
    expect(rowWidth).toBeLessThan(bay.width);
    const lastRowY = grid.rowStartY - (grid.pageSize - 1) * grid.rowGap;
    expect(lastRowY - grid.rowHeight / 2).toBeGreaterThan(bay.y - bay.height / 2);
    expect(grid.paginationY - 0.35).toBeGreaterThan(bay.y - bay.height / 2);
  });

  it('recomputes Fold closed → open → rotated → closed without cached aspect assumptions', () => {
    const sizes = [[343, 748], [690, 829], [829, 690], [343, 748]];
    const layouts = sizes.map(([width, height]) => studioLayoutForWidth(width, height));
    expect(layouts.map((layout) => layout.mode)).toEqual(['stacked', 'tablet', 'tablet', 'stacked']);
    expect(layouts[0]).toEqual(layouts[3]);
    expect(layouts.map((layout) => layout.canvasWidth)).toEqual([343, 690, 829, 343]);
  });

  it('keeps the original main navigation ordering for mouse and keyboard', () => {
    expect(STUDIO_ROUTES).toEqual(['today', 'settings', 'progress', 'projects', 'calendar', 'notes']);
  });

  it('survives a temporarily unmeasurable container before ResizeObserver fires', () => {
    const layout = studioLayoutForWidth(0);
    expect(layout.canvasWidth).toBeGreaterThan(0);
    expect(Number.isFinite(layout.canvasHeight)).toBe(true);
    expect(Number.isFinite(studioLayoutForWidth(Number.NaN).canvasHeight)).toBe(true);
  });
});

describe('Studio task card menu slots', () => {
  it.each([280, 320, 343, 390, 480, 639, 640, 690, 720, 844, 1099, 1100, 1920])(
    'reserves 44px completion/undo and menu targets plus readable text at %ipx', (width) => {
      const layout = studioLayoutForWidth(width);
      const fit = fitStudioViewEnvelope(layout.envelope, layout.canvasWidth / layout.canvasHeight);
      const unit = layout.canvasWidth / fit.width;
      const { rowWidth } = studioSceneMetrics(layout.narrow, layout.tablet);
      const slots = studioTaskCardSlots(rowWidth, unit);
      expect(slots.actionHitWidth * unit).toBeGreaterThanOrEqual(44 - 1e-10);
      expect(studioHitSize(0.70, unit) * unit).toBeGreaterThanOrEqual(44 - 1e-10);
      expect(slots.bodyWidth * unit).toBeGreaterThan(110);
      expect(slots.completeX).toBe(-rowWidth / 2 + 0.45);
      expect(slots.completeX + slots.actionHitWidth / 2).toBeLessThan(slots.bodyX - slots.bodyWidth / 2);
      expect(slots.bodyX + slots.bodyWidth / 2).toBeLessThan(slots.menuX - slots.actionHitWidth / 2);

      const camera = new OrthographicCamera(-fit.width / 2, fit.width / 2, fit.height / 2, -fit.height / 2, 0.1, 100);
      for (const yaw of [-22, 0, 22]) for (const pitch of [-12, 0, 24]) {
        camera.position.set(...studioViewPosition({ yaw, pitch }));
        camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true);
        const projectedX = (x: number, z: number) => new Vector3(x, 0, z).project(camera).x;
        for (const leftZ of [0.97, 1.29]) {
          expect(projectedX(slots.completeX + slots.actionHitWidth / 2, leftZ))
            .toBeLessThan(projectedX(slots.bodyX - slots.bodyWidth / 2, 0.95));
        }
        expect(projectedX(slots.bodyX + slots.bodyWidth / 2, 0.95))
          .toBeLessThan(projectedX(slots.menuX - slots.actionHitWidth / 2, 1.29));
      }
    }
  );
});

describe('Studio task scrolling', () => {
  it.each([3, 4])('only switches the %i-slot range when a card enters or leaves', (size) => {
    const positions = [0, 0.01, 0.75, 0.55, 1, 1.01, 1.2, 6.3, 5.9, 5, 0];
    const motion = createStudioTaskMotion();
    for (let i = 1; i < positions.length; i++) {
      const before = studioTaskWindow(25, positions[i - 1], size);
      const after = studioTaskWindow(25, positions[i], size);
      const snapshot = motion.getRangeOffset();
      motion.move(after.position);
      expect(motion.getRangeOffset() === snapshot)
        .toBe(before.start === after.start && before.end === after.end);
    }
  });

  it('requests frames only for new positions and stops after unmount', () => {
    const motion = createStudioTaskMotion();
    const frames: number[] = [];
    const unsubscribe = motion.subscribe(() => frames.push(motion.position));
    for (const value of [0, 0.2, 0.4, 0.4, 0.45, 1]) motion.move(value);
    unsubscribe();
    motion.move(2);
    expect(frames).toEqual([0.2, 0.4, 0.45, 1]);
  });

  it('collapses departing cards without inverting them before unmount', () => {
    expect(studioTaskRowPose(1, 4.3, 3).scale).toBe(0);
    expect(studioTaskRowPose(7, 1.7, 3).scale).toBe(0);
    expect(studioTaskRowPose(3, 2.3, 3).scale).toBe(1);
  });

  it('moves the middle row by the finger travel while the edges share one slot', () => {
    const a = 1.125;
    const b = 1.875;
    expect(studioTaskRowPose(2, a, 3).slot - studioTaskRowPose(2, b, 3).slot).toBe(b - a);
    expect(studioTaskRowPose(1, b, 3).scale + studioTaskRowPose(4, b, 3).scale).toBe(1);
  });

  it.each([[390, 844], [844, 390], [1366, 768], [1200, 1200]])(
    'scrolls by individual cards across the whole list at %i × %i', (width, height) => {
      const layout = studioLayoutForWidth(width, height);
      const surface = studioTaskScroll(layout);
      const { pageSize } = surface;
      const grid = studioTaskGrid(layout.narrow, layout.tablet);
      const unit = width / layout.envelope.width;
      const top = surface.y + surface.height / (2 * unit);
      const bottom = surface.y - surface.height / (2 * unit);
      expect(top).toBeLessThan(grid.sectionY);
      expect(top).toBeGreaterThan(grid.rowStartY + grid.rowHeight / 2);
      expect(bottom).toBeLessThan(grid.rowStartY - (pageSize - 1) * grid.rowGap - grid.rowHeight / 2);
      expect(bottom).toBeGreaterThan(grid.paginationY);
      expect(surface.step).toBe(Math.round(grid.rowGap * unit));
      expect(studioTaskScroll(studioLayoutForWidth(width, height + 400))).toEqual(surface);
      for (let offset = 0; offset <= 11 - pageSize; offset++) {
        const { rows } = studioTaskWindow(11, offset, pageSize);
        expect(rows).toEqual(Array.from({ length: pageSize }, (_, slot) => ({ index: offset + slot, slot, scale: 1 })));
      }
    }
  );

  it('keeps partially visible cards and their controls inside the task bay', () => {
    const { rows } = studioTaskWindow(10000, 50.25, 3);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({ index: 50, slot: -0.125, scale: 0.75 });
    expect(rows[3]).toEqual({ index: 53, slot: 2.375, scale: 0.25 });
  });

  it('clamps after completing the last row, filtering or overscrolling', () => {
    expect(studioTaskWindow(8, 6, 3)).toMatchObject({ start: 5, end: 8, last: 5 });
    expect(studioTaskWindow(0, 6, 3)).toMatchObject({ start: 0, end: 0, rows: [] });
    expect(studioTaskWindow(8, -3, 3)).toMatchObject({ start: 0, end: 3 });
    expect(studioTaskWindow(8, Number.NaN, 3)).toMatchObject({ start: 0, end: 3 });
  });
});

describe('Studio pointer targeting', () => {
  it('hits the same visual center despite canvas scrolling, offset and CSS scale', () => {
    const rectangles = [
      { left: 0, top: 0, width: 1200, height: 700 },
      { left: 135, top: 64, width: 900, height: 530 },
      { left: 16, top: -480, width: 390, height: 1288 }
    ];
    for (const bounds of rectangles) {
      const center = canvasPointer(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, bounds);
      expect(center.x).toBeCloseTo(0);
      expect(center.y).toBeCloseTo(0);
    }
  });

  it('maps visible corners correctly and leaves outside pointers outside the hit range', () => {
    const bounds = { left: 100, top: 50, width: 400, height: 800 };
    expect(canvasPointer(100, 50, bounds)).toEqual({ x: -1, y: 1 });
    expect(canvasPointer(500, 850, bounds)).toEqual({ x: 1, y: -1 });
    expect(canvasPointer(550, 900, bounds).x).toBeGreaterThan(1);
    expect(canvasPointer(550, 900, bounds).y).toBeLessThan(-1);
  });

  it('rejects scrolls and releases without a matching press while allowing normal hand movement', () => {
    expect(isStudioClick({ x: 20, y: 20 }, { x: 24, y: 23 })).toBe(true);
    expect(isStudioClick({ x: 20, y: 20 }, { x: 20, y: 95 })).toBe(false);
    expect(isStudioClick(null, { x: 20, y: 20 })).toBe(false);
  });
});
