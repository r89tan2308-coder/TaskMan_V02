import type { StudioLiquidBurst } from './studioLiquidEvents';
import type { StudioLiquidSurface } from './studioLiquidSurfaces';

export const STUDIO_LIQUID = {
  maxBursts: 3, dropsPerBurst: 6, instancesPerBurst: 31,
  durationMs: 3000, seenLimit: 64, maxSurfaces: 96,
  stepMs: 1000 / 60, maxStepsPerFrame: 12, maxWetPatches: 18,
  surfaceJumpDistance: 0.35
} as const;

export interface StudioLiquidPose {
  kind: 'meniscus' | 'drop' | 'tail' | 'wet';
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  angle: number; alpha: number;
  surfaceId?: string;
}
interface Point { x: number; y: number; }
interface ContourPoint extends Point { tx: number; ty: number; length: number; }
interface Attachment {
  id: string; side: number; progress: number; dwell: number;
  cardX: number; lastWet: number; surfaceX: number; surfaceY: number;
}
interface Drop extends Point {
  z: number; radius: number; delay: number; vx: number; vy: number;
  state: 'gather' | 'free' | 'attached' | 'dead';
  attachment: Attachment | null;
  ignored: Set<string>;
  previous: Point;
}
interface WetPatch {
  id: string; side: number; progress: number; cardX: number;
  radius: number; createdAt: number; role: StudioLiquidSurface['role'];
  surfaceX: number; surfaceY: number;
}
interface BurstState {
  lastNow: number; simulatedMs: number; accumulator: number;
  drops: Drop[]; patches: WetPatch[]; poses: StudioLiquidPose[];
}
export interface StudioActiveLiquidBurst extends StudioLiquidBurst {
  startedAt: number; seed: number;
  /** Renderer-private fixed-step state. Read poses through sampleStudioLiquidBurst. */
  state: BurstState;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => { const t = clamp01(value); return t * t * (3 - 2 * t); };
const random = (seed: number, index: number) => {
  const value = Math.sin(seed * 0.137 + index * 127.1) * 43758.5453;
  return value - Math.floor(value);
};
const seedFor = (id: string) => {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index++) seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  return seed >>> 0;
};
const validSurface = (surface: StudioLiquidSurface) => !!surface.id
  && [surface.x, surface.y, surface.z, surface.width, surface.height].every(Number.isFinite)
  && surface.width > 0 && surface.height > 0;
const edgeRadius = (surface: StudioLiquidSurface) => Math.min(surface.width, surface.height) * 0.22;
const angleFor = (dx: number, dy: number) => Math.atan2(-dx, dy);

function dimensions(surface: StudioLiquidSurface, radius: number) {
  const margin = radius * 0.55 + (radius > 0 ? 0.012 : 0);
  return { hx: surface.width / 2 + margin, hy: surface.height / 2 + margin,
    corner: edgeRadius(surface) + margin };
}

/** Top silhouette, not an AABB: the corners/round buttons have no phantom shelf. */
export function studioLiquidSurfaceTop(surface: StudioLiquidSurface, x: number, radius = 0): number | null {
  const { hx, hy, corner } = dimensions(surface, radius);
  const dx = Math.abs(x - surface.x);
  if (dx > hx) return null;
  if (surface.role === 'round') return surface.y + hy * Math.sqrt(Math.max(0, 1 - (dx / hx) ** 2));
  if (surface.role === 'card' || dx <= hx - corner) return surface.y + hy;
  return surface.y + hy - corner + Math.sqrt(Math.max(0, corner ** 2 - (dx - hx + corner) ** 2));
}

/** Half perimeter from top centre around the chosen side to bottom centre. */
function contour(surface: StudioLiquidSurface, radius: number, side: number, progress: number): ContourPoint {
  const { hx, hy, corner: r } = dimensions(surface, radius);
  const p = clamp01(progress);
  if (surface.role === 'round') {
    const theta = p * Math.PI;
    const tx = side * hx * Math.cos(theta), ty = -hy * Math.sin(theta);
    return { x: surface.x + side * hx * Math.sin(theta), y: surface.y + hy * Math.cos(theta),
      tx, ty, length: Math.PI * Math.sqrt((hx * hx + hy * hy) / 2) };
  }
  const a = hx - r, b = Math.PI * r / 2, c = 2 * (hy - r);
  const length = a * 2 + b * 2 + c;
  let d = p * length;
  let x: number, y: number, tx: number, ty: number;
  if (d <= a) { x = d; y = hy; tx = 1; ty = 0; }
  else if ((d -= a) <= b) {
    const theta = Math.PI / 2 - d / r;
    x = a + r * Math.cos(theta); y = hy - r + r * Math.sin(theta);
    tx = Math.sin(theta); ty = -Math.cos(theta);
  } else if ((d -= b) <= c) {
    x = hx; y = hy - r - d; tx = 0; ty = -1;
  } else if ((d -= c) <= b) {
    const theta = -d / r;
    x = a + r * Math.cos(theta); y = -hy + r + r * Math.sin(theta);
    tx = Math.sin(theta); ty = -Math.cos(theta);
  } else {
    d -= b; x = Math.max(0, a - d); y = -hy; tx = -1; ty = 0;
  }
  return { x: surface.x + side * x, y: surface.y + y, tx: side * tx, ty, length };
}
function contactProgress(surface: StudioLiquidSurface, radius: number, x: number): number {
  const { hx, corner: r } = dimensions(surface, radius);
  const dx = Math.min(hx, Math.abs(x - surface.x));
  if (surface.role === 'round') return Math.asin(clamp01(dx / hx)) / Math.PI;
  const d = dx <= hx - r ? dx : hx - r + r * Math.asin(clamp01((dx - hx + r) / r));
  return d / contour(surface, radius, 1, 0).length;
}

interface Contact { surface: StudioLiquidSurface; t: number; x: number; y: number; }
/** A swept segment tests top entry, including very thin lips between two frames. */
export function studioLiquidSweptContact(
  from: Point, to: Point, radius: number, surfaces: readonly StudioLiquidSurface[], ignored: ReadonlySet<string> = new Set()
): Contact | null {
  if (to.y > from.y) return null;
  let best: Contact | null = null;
  for (const surface of surfaces) {
    if (!validSurface(surface) || ignored.has(surface.id)) continue;
    const difference = (t: number) => {
      const top = studioLiquidSurfaceTop(surface, from.x + (to.x - from.x) * t, radius);
      return top === null ? Infinity : from.y + (to.y - from.y) * t - top;
    };
    // Segment subdivisions handle lateral entry into a rounded top's footprint.
    let lower = 0, previous = difference(0), found = false, upper = 1;
    for (let part = 1; part <= 4; part++) {
      const t = part / 4, next = difference(t);
      if (previous >= -0.0001 && next <= 0 && Number.isFinite(next)) {
        lower = (part - 1) / 4; upper = t; found = true; break;
      }
      previous = next;
    }
    if (!found) continue;
    for (let index = 0; index < 12; index++) {
      const middle = (lower + upper) / 2;
      if (difference(middle) > 0) lower = middle; else upper = middle;
    }
    const t = upper;
    const x = from.x + (to.x - from.x) * t;
    const y = studioLiquidSurfaceTop(surface, x, radius)!;
    // The first lip along gravity wins; nearly coincident layers prefer the
    // raised face, so a broad back plate cannot swallow a knob's actual contour.
    if (!best || t < best.t - 0.001 || (Math.abs(t - best.t) <= 0.001 && surface.z > best.surface.z)) {
      best = { surface, t, x, y };
    }
  }
  return best;
}

function createBurst(event: StudioLiquidBurst, now: number): StudioActiveLiquidBurst {
  const seed = seedFor(event.id);
  const drops: Drop[] = Array.from({ length: STUDIO_LIQUID.dropsPerBurst }, (_, index) => {
    const x = event.position[0] + (random(seed, index + 30) - 0.5) * 0.13;
    const y = Math.max(event.endY, event.position[1] - 0.042);
    return { x, y, z: event.position[2] + 0.025, radius: 0.049 + random(seed, index) * 0.023,
      delay: index * 135, vx: (random(seed, index + 10) - 0.5) * 0.035, vy: 0,
      state: 'gather', attachment: null, ignored: new Set(), previous: { x, y } };
  });
  return { ...event, position: [...event.position], startedAt: now, seed,
    state: { lastNow: now, simulatedMs: 0, accumulator: 0, drops, patches: [], poses: [] } };
}
function addPatch(active: StudioActiveLiquidBurst, drop: Drop, surface: StudioLiquidSurface) {
  const attached = drop.attachment!;
  active.state.patches.push({ id: surface.id, side: attached.side, progress: attached.progress,
    cardX: attached.cardX, radius: drop.radius, createdAt: active.state.simulatedMs, role: surface.role,
    surfaceX: surface.x, surfaceY: surface.y });
  if (active.state.patches.length > STUDIO_LIQUID.maxWetPatches) active.state.patches.shift();
  attached.lastWet = active.state.simulatedMs;
}
function release(drop: Drop, surface?: StudioLiquidSurface) {
  if (drop.attachment) drop.ignored.add(drop.attachment.id);
  const side = drop.attachment?.side ?? 1;
  drop.attachment = null;
  drop.state = 'free';
  drop.vx = side * 0.045;
  drop.vy = -0.18;
  if (surface) drop.z = surface.z + drop.radius * 0.7 + 0.035;
  drop.previous = { x: drop.x, y: drop.y };
}
function followAttachment(drop: Drop, surface: StudioLiquidSurface) {
  const attached = drop.attachment!;
  if (surface.role === 'card') {
    const spill = smooth((attached.dwell - 95) / 140);
    // A short capillary run along the lip is visible without traversing text.
    const drift = attached.side * 0.14 * smooth(attached.dwell / 240);
    drop.x = surface.x + Math.max(-surface.width / 2 + 0.07,
      Math.min(surface.width / 2 - 0.07, attached.cardX + drift));
    drop.y = surface.y + surface.height / 2 + drop.radius * 0.55 + 0.012
      - spill * (drop.radius * 1.5 + 0.035);
  } else {
    const point = contour(surface, drop.radius, attached.side, attached.progress);
    drop.x = point.x; drop.y = point.y;
  }
  drop.z = surface.z + drop.radius * 0.7 + 0.035;
}
function reconcileSurfaceMotion(active: StudioActiveLiquidBurst, byId: ReadonlyMap<string, StudioLiquidSurface>) {
  const jumped = new Set<string>();
  for (const drop of active.state.drops) {
    const attached = drop.attachment;
    if (!attached) continue;
    const surface = byId.get(attached.id);
    if (!surface) { release(drop); continue; }
    if (Math.hypot(surface.x - attached.surfaceX, surface.y - attached.surfaceY) > STUDIO_LIQUID.surfaceJumpDistance) {
      jumped.add(attached.id);
      release(drop);
    } else {
      attached.surfaceX = surface.x; attached.surfaceY = surface.y;
      followAttachment(drop, surface);
    }
  }
  active.state.patches = active.state.patches.filter((patch) => {
    const surface = byId.get(patch.id);
    if (!surface || jumped.has(patch.id)
      || Math.hypot(surface.x - patch.surfaceX, surface.y - patch.surfaceY) > STUDIO_LIQUID.surfaceJumpDistance) return false;
    patch.surfaceX = surface.x; patch.surfaceY = surface.y;
    return true;
  });
}
function stepBurst(active: StudioActiveLiquidBurst, surfaces: readonly StudioLiquidSurface[], byId: ReadonlyMap<string, StudioLiquidSurface>): number {
  const state = active.state, dt = STUDIO_LIQUID.stepMs / 1000;
  state.simulatedMs += STUDIO_LIQUID.stepMs;
  let contacts = 0;
  for (const drop of state.drops) {
    if (drop.state === 'dead' || state.simulatedMs < drop.delay) continue;
    if (drop.state === 'gather') {
      if (state.simulatedMs - drop.delay < 285) continue;
      drop.state = 'free';
    }
    drop.previous = { x: drop.x, y: drop.y };
    if (drop.state === 'attached') {
      const attached = drop.attachment!;
      const surface = byId.get(attached.id);
      if (!surface) { release(drop); continue; }
      attached.dwell += STUDIO_LIQUID.stepMs;
      if (surface.role === 'card') {
        // Briefly wet only the narrow lip; spill over the front, never slide
        // across the task label to reach the far edge of a wide card.
        followAttachment(drop, surface);
        if (attached.dwell >= 240) release(drop, surface);
      } else {
        const point = contour(surface, drop.radius, attached.side, attached.progress);
        const tangentLength = Math.hypot(point.tx, point.ty) || 1;
        const gravity = Math.abs(point.ty) / tangentLength;
        const { hx, corner } = dimensions(surface, drop.radius);
        // A wide key sheds at its lower corner. Surface tension does not drag
        // the bead all the way back along a flat underside to the key centre.
        const detachAt = surface.role === 'key' ? 1 - (hx - corner) / point.length : 1;
        if (attached.dwell > 90) {
          // Finite capillary creep starts on a flat crown; gravity accelerates
          // the side flow without bouncing or ejecting confetti.
          const speed = 0.86 + gravity * 1.22;
          attached.progress = Math.min(detachAt, attached.progress + speed * dt / point.length);
        }
        followAttachment(drop, surface);
        if (state.simulatedMs - attached.lastWet >= 125) addPatch(active, drop, surface);
        if (attached.progress >= detachAt) { drop.y -= 0.025; release(drop, surface); }
      }
      continue;
    }
    for (const id of drop.ignored) {
      const surface = byId.get(id);
      if (!surface || drop.y < surface.y - surface.height / 2 - drop.radius) drop.ignored.delete(id);
    }
    const nextVy = Math.max(-5.4, drop.vy - 3.8 * dt);
    const next = { x: drop.x + drop.vx * dt, y: drop.y + (drop.vy + nextVy) * dt * 0.5 };
    const contact = studioLiquidSweptContact(drop, next, drop.radius, surfaces, drop.ignored);
    if (contact) {
      const surface = contact.surface;
      const side = contact.x < surface.x ? -1 : 1;
      drop.x = contact.x; drop.y = contact.y; drop.z = surface.z + drop.radius * 0.7 + 0.035;
      drop.vx = 0; drop.vy = 0; drop.state = 'attached';
      drop.attachment = { id: surface.id, side, progress: contactProgress(surface, drop.radius, contact.x),
        dwell: 0, cardX: contact.x - surface.x, lastWet: state.simulatedMs,
        surfaceX: surface.x, surfaceY: surface.y };
      addPatch(active, drop, surface);
      contacts += 1;
    } else {
      drop.x = next.x; drop.y = next.y; drop.vy = nextVy;
      if (drop.y <= active.endY) { drop.y = active.endY; drop.state = 'dead'; }
    }
  }
  state.patches = state.patches.filter((patch) => state.simulatedMs - patch.createdAt < 920 && byId.has(patch.id));
  return contacts;
}

function buildPoses(active: StudioActiveLiquidBurst, now: number, byId: ReadonlyMap<string, StudioLiquidSurface>) {
  const state = active.state, elapsed = now - active.startedAt;
  const globalFade = 1 - smooth((elapsed - (STUDIO_LIQUID.durationMs - 500)) / 500);
  const poses: StudioLiquidPose[] = [];
  const poolAlpha = smooth(elapsed / 140) * (1 - smooth((elapsed - 720) / 410)) * globalFade;
  if (poolAlpha > 0.001) poses.push({ kind: 'meniscus', x: active.position[0], y: active.position[1] - 0.006,
    z: active.position[2] + 0.018, sx: 0.14, sy: 0.035, sz: 0.023, angle: 0, alpha: poolAlpha * 0.85 });
  for (const drop of state.drops) {
    const age = state.simulatedMs - drop.delay;
    if (age < 0 || drop.state === 'dead') continue;
    const gathering = smooth(age / 285), radius = drop.radius;
    const floorFade = smooth(Math.max(0, drop.y - active.endY) / 0.45);
    const alpha = smooth(age / 100) * floorFade * globalFade;
    if (alpha <= 0.001) continue;
    let angle = 0, sy = radius * (0.3 + gathering * (1 + Math.min(1, Math.abs(drop.vy) / 3.5) * 0.8));
    let sx = radius * (0.2 + gathering * 0.8);
    if (drop.attachment) {
      const surface = byId.get(drop.attachment.id)!;
      if (surface.role === 'card') { sx = radius * 1.3; sy = radius * 0.55; }
      else {
        const point = contour(surface, radius, drop.attachment.side, drop.attachment.progress);
        angle = angleFor(point.tx, point.ty); sx = radius * 0.82; sy = radius * 1.12;
      }
    }
    poses.push({ kind: 'drop', x: drop.x, y: drop.y, z: drop.z, sx, sy,
      sz: radius * (drop.attachment ? 0.38 : 0.6), angle, alpha, surfaceId: drop.attachment?.id });
    if (drop.state === 'free') {
      const dx = drop.x - drop.previous.x, dy = drop.y - drop.previous.y;
      const length = Math.hypot(dx, dy);
      if (length > 0.0001) {
        const tailLength = Math.min(0.25, 0.035 + Math.abs(drop.vy) * 0.03);
        poses.push({ kind: 'tail', x: drop.x - dx / length * tailLength * 0.70,
          y: drop.y - dy / length * tailLength * 0.70, z: drop.z - 0.009,
          sx: radius * 0.34, sy: tailLength, sz: radius * 0.15,
          angle: angleFor(dx, dy), alpha: alpha * 0.42 });
      }
    }
  }
  for (const patch of state.patches) {
    const surface = byId.get(patch.id);
    if (!surface) continue;
    const alpha = (1 - smooth((state.simulatedMs - patch.createdAt) / 920)) * 0.52 * globalFade;
    if (alpha <= 0.001) continue;
    const point = surface.role === 'card'
      ? { x: surface.x + patch.cardX, y: surface.y + surface.height / 2 + 0.015, tx: 1, ty: 0 }
      : contour(surface, patch.radius * 0.55, patch.side, patch.progress);
    poses.push({ kind: 'wet', x: point.x, y: point.y, z: surface.z + 0.021,
      sx: patch.radius * 0.37, sy: patch.radius * 1.30, sz: 0.013,
      angle: angleFor(point.tx, point.ty), alpha, surfaceId: patch.id });
  }
  state.poses = poses;
}

/**
 * A tiny 2.5D contact solver, not a fluid solver: six viscous beads constrained
 * to real visible silhouettes. Fixed 60Hz steps cap catch-up at 200ms/frame;
 * stalls slow the impression instead of teleporting through surfaces. The
 * independent wall-clock deadline still clears everything after 3 seconds.
 */
export class StudioLiquidTimeline {
  private live: StudioActiveLiquidBurst[] = [];
  private readonly seen = new Set<string>();
  private emittedCount = 0;
  private contactCount = 0;

  get activeCount() { return this.live.length; }
  get emitted() { return this.emittedCount; }
  get contacts() { return this.contactCount; }
  get rememberedCount() { return this.seen.size; }

  offer(burst: StudioLiquidBurst | null, now: number, enabled = true): boolean {
    if (!burst || !burst.id || !Number.isFinite(now) || now < 0 || this.seen.has(burst.id)) return false;
    this.seen.add(burst.id);
    if (this.seen.size > STUDIO_LIQUID.seenLimit) this.seen.delete(this.seen.values().next().value!);
    if (!enabled || !burst.position.every(Number.isFinite) || !Number.isFinite(burst.endY)
      || burst.endY >= burst.position[1]) return false;
    // Do not call advance here: a new offer has no collider snapshot and must
    // not detach a previous burst from a still-visible physical button.
    this.live = this.live.filter((item) => now - item.startedAt < STUDIO_LIQUID.durationMs);
    if (this.live.length === STUDIO_LIQUID.maxBursts) this.live.shift();
    this.live.push(createBurst(burst, now));
    this.emittedCount += 1;
    return true;
  }

  advance(now: number, surfaces: readonly StudioLiquidSurface[] = []): readonly StudioActiveLiquidBurst[] {
    if (!Number.isFinite(now) || now < 0) return this.live;
    this.live = this.live.filter((burst) => now - burst.startedAt < STUDIO_LIQUID.durationMs);
    const usable = surfaces.filter(validSurface).slice(0, STUDIO_LIQUID.maxSurfaces);
    const byId = new Map(usable.map((surface) => [surface.id, surface]));
    for (const active of this.live) {
      const state = active.state;
      if (now < state.lastNow) continue;
      // Keyed task rows may reflow by a whole row while retaining their object
      // UUID. Release at the last fluid position instead of teleporting water
      // with that UI relayout; small physical press motion still carries it.
      reconcileSurfaceMotion(active, byId);
      state.accumulator += Math.min(now - state.lastNow, STUDIO_LIQUID.stepMs * STUDIO_LIQUID.maxStepsPerFrame);
      state.lastNow = now;
      let steps = 0;
      while (state.accumulator + 0.000001 >= STUDIO_LIQUID.stepMs && steps < STUDIO_LIQUID.maxStepsPerFrame) {
        this.contactCount += stepBurst(active, usable, byId);
        state.accumulator = Math.max(0, state.accumulator - STUDIO_LIQUID.stepMs);
        steps += 1;
      }
      // Visibility/page changes must release attachments even if this requested
      // frame has less than one fixed step of elapsed time.
      for (const drop of state.drops) {
        if (!drop.attachment) continue;
        const surface = byId.get(drop.attachment.id);
        if (!surface) release(drop);
        else followAttachment(drop, surface);
      }
      state.patches = state.patches.filter((patch) => byId.has(patch.id));
      buildPoses(active, now, byId);
    }
    // When all beads have left the panel and the final wet marks have faded,
    // there is no reason to request frames until the maximum TTL.
    this.live = this.live.filter((active) => now - active.startedAt < 1130 || active.state.patches.length > 0
      || active.state.drops.some((drop) => drop.state !== 'dead'));
    return this.live;
  }

  clear() { this.live = []; }
}

/** Sampling never advances physics or allocates another collider scan. */
export function sampleStudioLiquidBurst(burst: StudioActiveLiquidBurst, now: number): StudioLiquidPose[] {
  const elapsed = now - burst.startedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= STUDIO_LIQUID.durationMs) return [];
  return burst.state.poses;
}
