import { Object3D, Vector3 } from 'three';

export interface StudioLiquidSurface {
  id: string;
  role: 'key' | 'card' | 'round';
  x: number;
  y: number;
  /** Front face in desk/world coordinates, not the source object's centre. */
  z: number;
  width: number;
  height: number;
}

export const STUDIO_LIQUID_SURFACE_LIMIT = 64;

interface Registration {
  object: Object3D;
  dimensions: [number, number, number];
  surface: StudioLiquidSurface;
}

const noCleanup = () => undefined;
const positiveFinite = (value: number) => Number.isFinite(value) && value > 0;

/**
 * Explicit silhouettes for centred, axis-aligned Studio Parts. Camera orbit
 * changes the view, not these world surfaces. No mesh raycasts or scene scans.
 */
export class StudioLiquidSurfaceRegistry {
  private readonly entries = new Map<Object3D, Registration>();
  private readonly surfaces: StudioLiquidSurface[] = [];
  private readonly position = new Vector3();
  private readonly scale = new Vector3();

  /**
   * Register the Part's outer group with its normalized source dimensions.
   * Its own desired/source scale and all parent press transforms are sampled.
   * Re-registering one object replaces only that object's previous registration.
   */
  register(
    object: Object3D,
    role: StudioLiquidSurface['role'],
    localDimensions: readonly [number, number, number]
  ): () => void {
    if (!(object instanceof Object3D) || !['key', 'card', 'round'].includes(role)
      || !Array.isArray(localDimensions) || localDimensions.length !== 3
      || !positiveFinite(localDimensions[0]) || !positiveFinite(localDimensions[1])
      || !positiveFinite(localDimensions[2])) return noCleanup;

    const entry: Registration = {
      object,
      dimensions: [localDimensions[0], localDimensions[1], localDimensions[2]],
      surface: { id: object.uuid, role, x: 0, y: 0, z: 0, width: 0, height: 0 }
    };
    this.entries.delete(object);
    this.entries.set(object, entry);
    if (this.entries.size > STUDIO_LIQUID_SURFACE_LIMIT) {
      this.entries.delete(this.entries.keys().next().value!);
    }
    return () => {
      // Old effect cleanups must not delete a newer registration for this ref.
      if (this.entries.get(object) === entry) this.entries.delete(object);
    };
  }

  /**
   * Call only while fluid is active, after the frame's press transforms.
   * The array, surface objects and math vectors are reused: consume immediately,
   * do not retain the result as an immutable snapshot across animation frames.
   */
  sample(): readonly StudioLiquidSurface[] {
    let count = 0;
    for (const entry of this.entries.values()) {
      let ancestor: Object3D | null = entry.object;
      while (ancestor && ancestor.visible) ancestor = ancestor.parent;
      if (ancestor) continue;

      const object = entry.object;
      object.updateWorldMatrix(true, false);
      // Three's decompose falls back to unit scale for singular matrices. A
      // zero-scaled/degenerate Part must not become a phantom unit collider.
      const determinant = object.matrixWorld.determinant();
      if (!Number.isFinite(determinant) || determinant === 0) continue;
      // Read the already-updated matrix directly. getWorldPosition/getWorldScale
      // would each repeat the complete ancestor update for every active frame.
      this.position.setFromMatrixPosition(object.matrixWorld);
      this.scale.setFromMatrixScale(object.matrixWorld);
      const width = entry.dimensions[0] * Math.abs(this.scale.x);
      const height = entry.dimensions[1] * Math.abs(this.scale.y);
      const depth = entry.dimensions[2] * Math.abs(this.scale.z);
      const front = this.position.z + depth / 2;
      if (!positiveFinite(width) || !positiveFinite(height) || !positiveFinite(depth)
        || !Number.isFinite(this.position.x) || !Number.isFinite(this.position.y)
        || !Number.isFinite(front)) continue;

      const surface = entry.surface;
      surface.x = this.position.x;
      surface.y = this.position.y;
      surface.z = front;
      surface.width = width;
      surface.height = height;
      this.surfaces[count++] = surface;
    }
    this.surfaces.length = count;
    return this.surfaces;
  }
}
