import { Mesh, Object3D } from 'three';

const SCROLL_SHADOW_INTERVAL_MS = 80;

/** Camera motion and material hover colours do not alter a fixed light's depth map. */
export class StudioShadowCache {
  private previous: string | null = null;
  private taskPosition = 0;
  private lastMove = -Infinity;
  private lastBake = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** Skip both scene traversal and the depth pass during rapid list motion.
   * The canvas renders on demand, so a skipped final pose needs one more frame. */
  shouldBake(scene: Object3D, position: number, forced: boolean, invalidate: () => void): boolean {
    const now = performance.now();
    if (position !== this.taskPosition) {
      this.taskPosition = position;
      this.lastMove = now;
    }
    if (!forced && now - this.lastBake < SCROLL_SHADOW_INTERVAL_MS && now - this.lastMove < SCROLL_SHADOW_INTERVAL_MS) {
      if (this.timer === undefined) {
        // Allow the next natural scroll frame to refresh first. The timer
        // only covers a pause and never gets pushed back by later moves.
        this.timer = setTimeout(() => {
          this.timer = undefined;
          invalidate();
        }, SCROLL_SHADOW_INTERVAL_MS);
      }
      return false;
    }
    this.cancelPending();
    // Refresh the signature even when a light or viewport change forced a bake.
    if (!this.changed(scene) && !forced) return false;
    this.lastBake = now;
    return true;
  }

  cancelPending() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  changed(scene: Object3D): boolean {
    scene.updateMatrixWorld(true);
    const parts: string[] = [];
    scene.traverseVisible((object) => {
      // PCF renders casters only. A moved transparent receiver or liquid effect
      // cannot change this depth map and must not trigger an unnecessary bake.
      if (!(object instanceof Mesh) || !object.castShadow) return;
      parts.push(`${object.geometry.uuid}:${object.matrixWorld.elements.join(',')}`);
    });
    // Tinting can replace a mesh with an identical clone. Its new object UUID
    // and traversal order are irrelevant to the light's depth map.
    const signature = parts.sort().join('|');
    if (signature === this.previous) return false;
    this.previous = signature;
    return true;
  }
}
