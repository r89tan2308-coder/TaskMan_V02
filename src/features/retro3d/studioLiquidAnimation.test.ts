import { describe, expect, it } from 'vitest';
import {
  STUDIO_LIQUID, StudioLiquidTimeline, sampleStudioLiquidBurst,
  studioLiquidSurfaceTop, studioLiquidSweptContact
} from './studioLiquidAnimation';
import type { StudioActiveLiquidBurst, StudioLiquidPose } from './studioLiquidAnimation';
import type { StudioLiquidBurst } from './studioLiquidEvents';
import type { StudioLiquidSurface } from './studioLiquidSurfaces';

const burst = (id = 'completion-1'): StudioLiquidBurst => ({ id, position: [0, 1.5, 0.94], endY: -3.2 });
const round: StudioLiquidSurface = { id: 'knob', role: 'round', x: 0, y: 0, z: 0.88, width: 0.48, height: 0.48 };
const card: StudioLiquidSurface = { id: 'card', role: 'card', x: 0, y: 0, z: 0.67, width: 2.5, height: 0.94 };
const key: StudioLiquidSurface = { id: 'key', role: 'key', x: 0, y: 0, z: 0.74, width: 1.3, height: 0.50 };
const start = (event = burst()) => {
  const timeline = new StudioLiquidTimeline();
  timeline.offer(event, 0);
  return { timeline, active: timeline.advance(0)[0] };
};
const poses = (active: StudioActiveLiquidBurst, now: number) => sampleStudioLiquidBurst(active, now);
function run(timeline: StudioLiquidTimeline, until: number, surfaces: readonly StudioLiquidSurface[] = [], from = 0, interval = 1000 / 60) {
  for (let time = from + interval; time < until - 0.000001; time += interval) timeline.advance(time, surfaces);
  return timeline.advance(until, surfaces);
}
function firstAttached(timeline: StudioLiquidTimeline, active: StudioActiveLiquidBurst, surface = round) {
  for (let now = 20; now < 2200; now += 20) {
    timeline.advance(now, [surface]);
    const pose = poses(active, now).find((item) => item.kind === 'drop' && item.surfaceId === surface.id);
    if (pose) return { now, pose: { ...pose } };
  }
  throw new Error('No surface contact');
}

describe('renderer-local completion liquid queue', () => {
  it('emits once per confirmation and copies mutable position data', () => {
    const timeline = new StudioLiquidTimeline(), event = burst();
    expect(timeline.offer(event, 100)).toBe(true);
    event.position[0] = 99;
    expect(timeline.advance(100)[0].position[0]).toBe(0);
    expect(timeline.offer(burst(), 200)).toBe(false);
    expect(timeline.activeCount).toBe(1);
    expect(timeline.emitted).toBe(1);
  });
  it('consumes disabled/reduced/hidden confirmations without replay on resume', () => {
    const timeline = new StudioLiquidTimeline();
    expect(timeline.offer(burst(), 100, false)).toBe(false);
    expect(timeline.offer(burst(), 200)).toBe(false);
    expect(timeline.activeCount).toBe(0);
    expect(timeline.emitted).toBe(0);
    expect(timeline.offer(burst('new-confirmation'), 200)).toBe(true);
  });
  it('clears moving beads and wet marks but retains consumed ids', () => {
    const { timeline, active } = start();
    firstAttached(timeline, active);
    expect(timeline.contacts).toBeGreaterThan(0);
    timeline.clear();
    expect(timeline.activeCount).toBe(0);
    expect(timeline.advance(1500, [round])).toEqual([]);
    expect(timeline.offer(burst(), 1500)).toBe(false);
  });
  it('caps rapid input to three bursts and remembers displaced events', () => {
    const timeline = new StudioLiquidTimeline();
    for (let i = 0; i < 20; i++) timeline.offer(burst(`completion-${i}`), 100 + i);
    expect(timeline.activeCount).toBe(3);
    expect(timeline.advance(120).map((item) => item.id)).toEqual(['completion-17', 'completion-18', 'completion-19']);
    expect(timeline.offer(burst('completion-0'), 121)).toBe(false);
  });
  it('offering another completion does not remove colliders from an attached burst', () => {
    const { timeline, active } = start();
    const { now } = firstAttached(timeline, active);
    const before = poses(active, now).filter((pose) => pose.surfaceId === round.id).length;
    expect(timeline.offer(burst('second'), now + 1)).toBe(true);
    expect(poses(active, now + 1).filter((pose) => pose.surfaceId === round.id)).toHaveLength(before);
  });
  it('hard-stops even a bead still creeping around a very large dial', () => {
    const { timeline, active } = start();
    const dial = { ...round, width: 5, height: 5, y: -2 };
    run(timeline, STUDIO_LIQUID.durationMs - 1, [dial]);
    expect(timeline.contacts).toBeGreaterThan(0);
    expect(poses(active, STUDIO_LIQUID.durationMs - 1).every((pose) => pose.alpha < 0.001)).toBe(true);
    expect(timeline.advance(STUDIO_LIQUID.durationMs, [dial])).toEqual([]);
    expect(poses(active, STUDIO_LIQUID.durationMs)).toEqual([]);
    expect(timeline.offer(burst(), STUDIO_LIQUID.durationMs)).toBe(false);
  });
  it('goes quiet early when droplets leave the panel and no wet marks remain', () => {
    const { timeline } = start();
    run(timeline, 4000);
    expect(timeline.activeCount).toBe(0);
    expect(timeline.contacts).toBe(0);
    expect(timeline.offer(burst(), 4200)).toBe(false);
  });
  it('keeps a short-panel meniscus only until its own fade is finished', () => {
    const { timeline } = start({ ...burst(), endY: 1.49 });
    run(timeline, 1000);
    expect(timeline.activeCount).toBe(1);
    run(timeline, 1200, [], 1000);
    expect(timeline.activeCount).toBe(0);
  });
  it('bounds remembered confirmations over mounted lifetime', () => {
    const timeline = new StudioLiquidTimeline();
    for (let i = 0; i < 1000; i++) timeline.offer(burst(`completion-${i}`), i, false);
    expect(timeline.rememberedCount).toBe(STUDIO_LIQUID.seenLimit);
    expect(timeline.offer(burst('completion-999'), 1200)).toBe(false);
  });
  it.each([
    null, { ...burst(), id: '' }, { ...burst(), endY: NaN }, { ...burst(), endY: 3 },
    { ...burst(), position: [NaN, 2.5, 0.93] }, { ...burst(), position: [0, Infinity, 0.93] }
  ])('ignores malformed/non-downward event %#', (event) => {
    const timeline = new StudioLiquidTimeline();
    expect(timeline.offer(event as StudioLiquidBurst | null, 100)).toBe(false);
    expect(timeline.activeCount).toBe(0);
  });
  it.each([NaN, Infinity, -1])('ignores invalid timestamp %s', (now) => {
    const timeline = new StudioLiquidTimeline();
    expect(timeline.offer(burst(), now)).toBe(false);
    expect(timeline.offer(burst(), 100)).toBe(true);
  });
});

describe('swept real-silhouette contact', () => {
  it('hits a circular crown below its AABB corner height', () => {
    const surface = { ...round, width: 1, height: 1 };
    const hit = studioLiquidSweptContact({ x: 0.48, y: 1 }, { x: 0.48, y: -1 }, 0.05, [surface])!;
    const radius = 0.5 + 0.05 * 0.55 + 0.012;
    expect(hit.surface.id).toBe(round.id);
    expect(hit.y).toBeCloseTo(Math.sqrt(radius * radius - 0.48 * 0.48), 8);
    expect(hit.y).toBeLessThan(0.35);
  });
  it('does not invent a flat shelf over empty rounded-key corners', () => {
    const surface = { ...key, width: 1.6, height: 0.6 };
    expect(studioLiquidSurfaceTop(surface, 0.79)!).toBeLessThan(0.3);
    expect(studioLiquidSurfaceTop(surface, 0.801)).toBeNull();
    expect(studioLiquidSurfaceTop(surface, 0)!).toBe(0.3);
  });
  it('catches a very thin card lip crossed entirely in a large swept segment', () => {
    const thin = { ...card, height: 0.015 };
    const hit = studioLiquidSweptContact({ x: 0, y: 2 }, { x: 0, y: -3 }, 0.05, [thin])!;
    expect(hit.surface.id).toBe(card.id);
    expect(hit.y).toBeCloseTo(0.015 / 2 + 0.05 * 0.55 + 0.012);
    expect(hit.t).toBeGreaterThan(0);
    expect(hit.t).toBeLessThan(1);
  });
  it('chooses the raised face for coincident top entries regardless of registry order', () => {
    const back = { ...card, height: 0.48 };
    for (const surfaces of [[back, round], [round, back]]) {
      expect(studioLiquidSweptContact({ x: 0, y: 1 }, { x: 0, y: -1 }, 0.05, surfaces)!.surface.id).toBe(round.id);
    }
  });
  it('ignores a spilled card until released and does not collide while moving upward', () => {
    expect(studioLiquidSweptContact({ x: 0, y: 1 }, { x: 0, y: -1 }, 0.05, [card], new Set([card.id]))).toBeNull();
    expect(studioLiquidSweptContact({ x: 0, y: -1 }, { x: 0, y: 1 }, 0.05, [card])).toBeNull();
  });
});

describe('viscous surface flow', () => {
  it('briefly wets the card lip, then catches the raised knob on that same card', () => {
    const { timeline, active } = start(), visited = new Set<string>(), z = new Map<string, number>();
    const cardX: number[] = [];
    for (let now = 20; now < 3400; now += 20) {
      timeline.advance(now, [card, round]);
      for (const pose of poses(active, now).filter((pose) => pose.kind === 'drop' && pose.surfaceId)) {
        visited.add(pose.surfaceId!); z.set(pose.surfaceId!, pose.z);
        if (pose.surfaceId === card.id) cardX.push(pose.x);
      }
    }
    expect(visited).toEqual(new Set([card.id, round.id]));
    expect(timeline.contacts).toBe(12); // Each of six beads catches each surface once.
    expect(z.get(card.id)!).toBeGreaterThan(card.z);
    expect(z.get(round.id)!).toBeGreaterThan(round.z);
    // The lip now visibly drifts sideways before spilling, not a straight fall.
    expect(Math.max(...cardX) - Math.min(...cardX)).toBeGreaterThan(0.25);
    expect(Math.max(...cardX) - Math.min(...cardX)).toBeLessThan(0.5);
  });
  it('starts on the clicked knob, rounds its sides, then contacts the stable next row before fading', () => {
    const firstKnob = { ...round, id: 'source-knob', width: 0.46, height: 0.46 };
    const nextKnob = { ...firstKnob, id: 'next-knob', y: -1.12 };
    const firstCard = { ...card, id: 'source-card', x: 2.29, width: 5.48, height: 0.98 };
    const nextCard = { ...firstCard, id: 'next-card', y: -1.12 };
    const { timeline, active } = start({ ...burst(), position: [0, 0.34, 0.94] });
    const visited = new Set<string>();
    let firstContact = '', sideExtent = 0;
    for (let now = 20; now < STUDIO_LIQUID.durationMs; now += 20) {
      timeline.advance(now, [firstCard, firstKnob, nextCard, nextKnob]);
      for (const pose of poses(active, now).filter((item) => item.kind === 'drop' && item.surfaceId)) {
        if (!firstContact) firstContact = pose.surfaceId!;
        visited.add(pose.surfaceId!);
        if (pose.surfaceId === firstKnob.id) sideExtent = Math.max(sideExtent, Math.abs(pose.x));
      }
    }
    expect(firstContact).toBe(firstKnob.id);
    expect(sideExtent).toBeGreaterThan(0.23);
    expect(visited.has(nextCard.id)).toBe(true);
    expect(visited.has(nextKnob.id)).toBe(true);
    expect(timeline.advance(STUDIO_LIQUID.durationMs, [firstCard, firstKnob, nextCard, nextKnob])).toEqual([]);
  });
  it('follows the actual circular perimeter and detaches below its bottom', () => {
    const { timeline, active } = start();
    let attached = 0, side = false, detachedBelow = false;
    for (let now = 20; now < 3500; now += 20) {
      timeline.advance(now, [round]);
      for (const pose of poses(active, now).filter((pose) => pose.kind === 'drop')) {
        if (pose.surfaceId === round.id) {
          const radius = pose.sx / 0.82, perimeterRadius = round.width / 2 + radius * 0.55 + 0.012;
          expect((pose.x - round.x) ** 2 + (pose.y - round.y) ** 2).toBeCloseTo(perimeterRadius ** 2, 6);
          if (Math.abs(pose.x) > round.width / 2) side = true;
          attached++;
        } else if (pose.y < round.y - round.height / 2 - 0.12) detachedBelow = true;
      }
    }
    expect(attached).toBeGreaterThan(0);
    expect(side).toBe(true);
    expect(detachedBelow).toBe(true);
    expect(timeline.contacts).toBe(6);
  });
  it('flows around rounded keys, then sheds at lower corners instead of crawling under labels', () => {
    const { timeline, active } = start();
    const wide = { ...key, width: 2.2, height: 0.6 };
    const released: StudioLiquidPose[] = [];
    for (let now = 20; now < 5100; now += 20) {
      timeline.advance(now, [wide]);
      for (const pose of poses(active, now).filter((pose) => pose.kind === 'drop')) {
        if (pose.surfaceId === wide.id) {
          const radius = pose.sx / 0.82, margin = radius * 0.55 + 0.012;
          const hx = wide.width / 2 + margin, hy = wide.height / 2 + margin;
          const corner = Math.min(wide.width, wide.height) * 0.22 + margin;
          const qx = Math.abs(pose.x - wide.x) - (hx - corner);
          const qy = Math.abs(pose.y - wide.y) - (hy - corner);
          const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - corner;
          expect(sdf).toBeCloseTo(0, 5);
        } else if (pose.y < wide.y - wide.height / 2 - 0.05 && pose.y > wide.y - wide.height / 2 - 0.25) {
          released.push({ ...pose });
        }
      }
    }
    expect(released.length).toBeGreaterThan(0);
    expect(released.every((pose) => Math.abs(pose.x) > wide.width * 0.4)).toBe(true);
  });
  it('moves attached beads and wet marks with the live face, including press Z travel', () => {
    const { timeline, active } = start();
    const { now } = firstAttached(timeline, active);
    const before = poses(active, now).filter((pose) => pose.surfaceId === round.id).map((pose) => ({ ...pose }));
    const moved = { ...round, x: round.x + 0.12, y: round.y + 0.06, z: round.z - 0.14 };
    timeline.advance(now, [moved]); // No fixed step: geometry synchronization still happens.
    const after = poses(active, now).filter((pose) => pose.surfaceId === round.id);
    expect(after.length).toBe(before.length);
    for (let i = 0; i < before.length; i++) {
      expect(after[i].x - before[i].x).toBeCloseTo(0.12);
      expect(after[i].y - before[i].y).toBeCloseTo(0.06);
      expect(after[i].z - before[i].z).toBeCloseTo(-0.14);
    }
  });
  it.each([0, 20])('releases water in place when a keyed row jumps upward, dt=%ims', (delta) => {
    const { timeline, active } = start();
    const { now, pose } = firstAttached(timeline, active);
    const movedRow = { ...round, y: round.y + 1.08 };
    timeline.advance(now + delta, [movedRow]);
    const frame = poses(active, now + delta);
    expect(frame.some((item) => item.surfaceId === round.id)).toBe(false);
    const drop = frame.find((item) => item.kind === 'drop')!;
    expect(drop.x).toBeCloseTo(pose.x, 2);
    expect(drop.y).toBeLessThanOrEqual(pose.y + 0.0001);
    expect(drop.y).toBeGreaterThan(pose.y - 0.05);
  });
  it('releases immediately when a collider is removed, with no phantom wet marks', () => {
    const { timeline, active } = start();
    const { now, pose } = firstAttached(timeline, active);
    timeline.advance(now, []);
    expect(poses(active, now).some((item) => item.surfaceId === round.id)).toBe(false);
    run(timeline, now + 200, [], now);
    expect(poses(active, now + 200).some((item) => item.kind === 'drop' && item.y < pose.y)).toBe(true);
  });
  it('keeps faded wet rivulets on the surface briefly after a droplet leaves', () => {
    const { timeline, active } = start();
    let hasLingering = false;
    for (let now = 20; now < 3900; now += 20) {
      timeline.advance(now, [round]);
      const frame = poses(active, now);
      if (frame.some((pose) => pose.kind === 'wet') && !frame.some((pose) => pose.kind === 'drop' && pose.surfaceId)) {
        hasLingering = true;
      }
    }
    expect(hasLingering).toBe(true);
    timeline.advance(STUDIO_LIQUID.durationMs, [round]);
    expect(timeline.activeCount).toBe(0);
  });
});

describe('bounded fixed-step liquid work', () => {
  it('is frame-rate independent at ordinary 30/60/120Hz rendering', () => {
    const snapshots = [30, 60, 120].map((fps) => {
      const { timeline, active } = start();
      run(timeline, 1800, [card, round], 0, 1000 / fps);
      return { contacts: timeline.contacts, frame: poses(active, 1800) };
    });
    expect(snapshots[0].contacts).toBe(snapshots[1].contacts);
    expect(snapshots[1].contacts).toBe(snapshots[2].contacts);
    for (let variant = 1; variant < snapshots.length; variant++) {
      expect(snapshots[variant].frame).toHaveLength(snapshots[0].frame.length);
      for (let i = 0; i < snapshots[0].frame.length; i++) {
        expect(snapshots[variant].frame[i].x).toBeCloseTo(snapshots[0].frame[i].x, 7);
        expect(snapshots[variant].frame[i].y).toBeCloseTo(snapshots[0].frame[i].y, 7);
      }
    }
  });
  it('bounds catch-up work after a stall instead of tunneling across all controls', () => {
    const { timeline, active } = start();
    timeline.advance(2000, [card, round]);
    expect(active.state.simulatedMs).toBeLessThanOrEqual(201);
    expect(poses(active, 2000).filter((pose) => pose.kind === 'drop').every((pose) => pose.y > card.y + card.height / 2)).toBe(true);
    expect(timeline.advance(STUDIO_LIQUID.durationMs, [card, round])).toEqual([]);
  });
  it('keeps all poses finite, bounded, and within the fixed 31-instance budget', () => {
    const { timeline, active } = start();
    for (let now = 0; now < STUDIO_LIQUID.durationMs; now += 17) {
      timeline.advance(now, [card, round, { ...key, y: -1.25 }]);
      const frame = poses(active, now);
      expect(frame.length).toBeLessThanOrEqual(STUDIO_LIQUID.instancesPerBurst);
      expect(frame.filter((pose) => pose.kind === 'wet').length).toBeLessThanOrEqual(STUDIO_LIQUID.maxWetPatches);
      for (const pose of frame) {
        for (const property of ['x', 'y', 'z', 'sx', 'sy', 'sz', 'angle', 'alpha'] as const) {
          expect(Number.isFinite(pose[property])).toBe(true);
        }
        expect(Math.min(pose.sx, pose.sy, pose.sz)).toBeGreaterThan(0);
        expect(pose.alpha).toBeGreaterThan(0);
        expect(pose.alpha).toBeLessThanOrEqual(1);
      }
    }
  });
  it('ignores invalid surface geometry and invalid advance clocks', () => {
    const { timeline, active } = start();
    const invalid = [{ ...round, width: NaN }, { ...card, height: 0 }];
    run(timeline, 1400, invalid);
    expect(timeline.contacts).toBe(0);
    const before = poses(active, 1400);
    timeline.advance(NaN, [round]);
    timeline.advance(-1, [round]);
    expect(poses(active, 1400)).toBe(before);
  });
  it('sampling is read-only and returns no poses outside the hard interval', () => {
    const { timeline, active } = start();
    run(timeline, 1400, [round]);
    const frame = poses(active, 1400);
    expect(poses(active, 1400)).toBe(frame);
    for (const now of [-1, NaN, STUDIO_LIQUID.durationMs, 100000]) expect(poses(active, now)).toEqual([]);
  });
});
