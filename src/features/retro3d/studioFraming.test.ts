import { describe, expect, it } from 'vitest';
import { OrthographicCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { canvasPointer, studioHitSize, studioLayoutForWidth, studioSceneMetrics, studioTaskGrid } from './studioLayout';
import { fitStudioViewEnvelope, studioViewEnvelope, studioViewPosition } from './studioView';

type SceneBox = [x: number, y: number, z: number, width: number, height: number, depth: number];

/** Independent fixtures for actual StudioTodayCanvas geometry and hit planes,
 * including the nested z=1.29 controls and the bottom key's expanded target. */
function renderedBoxes(width: number) {
  const layout = studioLayoutForWidth(width);
  const { narrow, tablet, worldWidth, worldHeight, envelope } = layout;
  const unit = width / envelope.width;
  const { bay, day, reward, dial, rowWidth } = studioSceneMetrics(narrow, tablet);
  const grid = studioTaskGrid(narrow, tablet);
  const boxes: SceneBox[] = [[0, 0, -0.40, worldWidth - 0.44, worldHeight - 0.42, 0.72]];
  for (const panel of [bay, day, reward]) {
    boxes.push([panel.x, panel.y, -0.03, panel.width, panel.height, 0.50]);
    boxes.push([panel.x + 0.035, panel.y - 0.045, -0.035, panel.width + 0.23, panel.height + 0.23, 0]);
  }
  const key = (x: number, y: number, keyWidth: number, height: number, baseZ = 0) => {
    boxes.push([x, y, baseZ + 0.50, keyWidth, height, 0.48]);
    boxes.push([x, y - 0.065, baseZ + 0.36, keyWidth * 0.99, height * 0.99, 0.48 * 0.99]);
    boxes.push([x, y - 0.065, baseZ + 0.29, keyWidth + 0.025, height + 0.035, 0.10]);
    boxes.push([x, y, baseZ + 0.83, studioHitSize(Math.max(keyWidth, 0.76), unit), studioHitSize(Math.max(height, 0.70), unit), 0]);
  };
  for (let index = 0; index < 6; index += 1) {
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
  boxes.push([dial.x, dial.y, 0.55, dial.diameter, dial.diameter, 0.58]);
  boxes.push([dial.x, dial.y, 0.92, dial.diameter, dial.diameter, 0]);
  for (let index = 0; index < grid.pageSize; index += 1) {
    const y = grid.rowStartY - index * grid.rowGap;
    const completeX = bay.x - rowWidth / 2 + 0.45;
    const menuX = bay.x + rowWidth / 2 - 0.45;
    boxes.push([bay.x, y, 0.46, rowWidth, grid.rowHeight, 0.42]);
    boxes.push([completeX, y, 0.97, studioHitSize(0.68, unit), studioHitSize(grid.rowHeight, unit), 0]);
    key(completeX, y, 0.62, 0.46, 0.46);
    key(menuX, y, 0.62, 0.46, 0.46);
  }
  return { layout, boxes };
}

describe('Studio scene framing', () => {
  it.each([280, 320, 343, 390, 480, 639, 640, 690, 844, 1099, 1100, 1920, 2560])(
    'contains rendered layers, pressed caps and 44px planes throughout the orbit at %ipx', (width) => {
      const { layout, boxes } = renderedBoxes(width);
      const { envelope } = layout;
      const old = studioViewEnvelope(layout.worldWidth, layout.worldHeight);
      // This also proves the old fit used to reserve targets is conservative.
      expect(envelope.width).toBeLessThan(old.width);
      const camera = new OrthographicCamera(-envelope.width / 2, envelope.width / 2, envelope.height / 2, -envelope.height / 2, 0.1, 100);
      const corners = boxes.flatMap(([x, y, z, w, h, d]) => [-1, 1].flatMap((sx) => [-1, 1].flatMap((sy) =>
        [-1, 1].map((sz) => new Vector3(x + sx * w / 2, y + sy * h / 2, z + sz * d / 2)))));
      let maximumX = 0;
      let maximumY = 0;
      const projected = new Vector3();
      for (let yaw = -22; yaw <= 22; yaw += 1) for (let pitch = -12; pitch <= 24; pitch += 1) {
        camera.position.set(...studioViewPosition({ yaw, pitch }));
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld(true);
        for (const corner of corners) {
          projected.copy(corner).project(camera);
          maximumX = Math.max(maximumX, Math.abs(projected.x));
          maximumY = Math.max(maximumY, Math.abs(projected.y));
        }
      }
      expect(maximumX).toBeLessThan(1);
      expect(maximumY).toBeLessThan(1);
    }
  );

  it.each([320, 390])('enlarges the portrait chassis by at least 8% at %ipx', (width) => {
    const layout = studioLayoutForWidth(width);
    const old = studioViewEnvelope(layout.worldWidth, layout.worldHeight);
    expect(old.width / layout.envelope.width).toBeGreaterThan(1.08);
    expect((layout.worldWidth - 0.44) / layout.envelope.width).toBeGreaterThan(0.95);
    expect(layout.envelope).toEqual(studioLayoutForWidth(width, 240).envelope);
    expect(layout.envelope).toEqual(studioLayoutForWidth(width, 1600).envelope);
  });

  it('keeps the same zoom and exact raycast when a raised key turns and the canvas scrolls', () => {
    const layout = studioLayoutForWidth(320);
    const bounds = { left: 17, top: -360, width: 320, height: layout.canvasHeight };
    const fit = fitStudioViewEnvelope(layout.envelope, bounds.width / bounds.height);
    const camera = new OrthographicCamera(-fit.width / 2, fit.width / 2, fit.height / 2, -fit.height / 2, 0.1, 100);
    const projection = camera.projectionMatrix.clone();
    const key = new Vector3(2.29, -0.48, 1.29);
    const raycaster = new Raycaster();
    for (const view of [{ yaw: 0, pitch: 0 }, { yaw: -22, pitch: -12 }, { yaw: 22, pitch: 24 }]) {
      camera.position.set(...studioViewPosition(view));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      expect(camera.projectionMatrix.equals(projection)).toBe(true);
      const point = key.clone().project(camera);
      const pointer = canvasPointer(bounds.left + (point.x + 1) * bounds.width / 2, bounds.top + (1 - point.y) * bounds.height / 2, bounds);
      raycaster.setFromCamera(new Vector2(pointer.x, pointer.y), camera);
      const hit = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 0, 1), -key.z), new Vector3());
      expect(hit?.distanceTo(key)).toBeLessThan(1e-10);
    }
  });
});
