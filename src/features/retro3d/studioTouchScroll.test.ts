import { describe, expect, it } from 'vitest';
import { StudioDragGesture } from './studioView';
import { StudioTouchScroll, studioTouchScrollTop, STUDIO_TOUCH_SCROLL_MAX_DELTA } from './studioTouchScroll';

const touch = (id: number, y = 200) => ({
  pointerId: id, pointerType: 'touch', button: 0, clientY: y, clientX: 100, isPrimary: id === 1
});
const pair = () => {
  const scroll = new StudioTouchScroll();
  scroll.begin(touch(1), true);
  scroll.begin(touch(2), true);
  return scroll;
};

describe('opt-in two-finger scene scroll', () => {
  it('does not own a one-finger move or an unrelated pointer', () => {
    const scroll = new StudioTouchScroll();
    scroll.begin(touch(1), true);
    expect(scroll.move(touch(1, 150))).toBeNull();
    expect(scroll.move(touch(7, 150))).toBeNull();
  });

  it('waits for a centroid threshold and returns incremental natural-scroll deltas', () => {
    const scroll = pair();
    expect(scroll.move(touch(1, 194))).toBe(0);
    expect(scroll.move(touch(2, 194))).toBe(0);
    expect(scroll.move(touch(1, 192))).toBe(7);
    expect(scroll.move(touch(2, 192))).toBe(1);
    expect(scroll.move(touch(1, 180))).toBe(6);
    expect(scroll.move(touch(2, 180))).toBe(6);
  });

  it('scrolls upward when fingers move downward', () => {
    const scroll = pair();
    expect(scroll.move(touch(1, 220))).toBe(-10);
    expect(scroll.move(touch(2, 220))).toBe(-10);
  });

  it('anchors the pair at the current first-finger position, not its old orbit origin', () => {
    const scroll = new StudioTouchScroll();
    scroll.begin(touch(1, 300), true);
    scroll.move(touch(1, 200));
    scroll.begin(touch(2, 200), true);
    expect(scroll.move(touch(1, 200))).toBe(0);
    expect(scroll.move(touch(2, 180))).toBe(10);
  });

  it('does not re-anchor duplicate pointerdown delivery', () => {
    const scroll = pair();
    scroll.begin(touch(1, 900), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it.each([1, 2])('blocks a pair if contact %s begins outside Canvas', (outsideId) => {
    const scroll = new StudioTouchScroll();
    scroll.begin(touch(1), outsideId !== 1);
    scroll.begin(touch(2), outsideId !== 2);
    expect(scroll.move(touch(1, 150))).toBeNull();
    expect(scroll.move(touch(2, 150))).toBeNull();
  });

  it('blocks mixed pen/touch contacts without intercepting ordinary mouse movement', () => {
    const scroll = new StudioTouchScroll();
    scroll.begin({ ...touch(3), pointerType: 'mouse' }, true);
    scroll.begin({ ...touch(4), pointerType: 'pen' }, true);
    scroll.begin(touch(1), true);
    scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 150))).toBeNull();
  });

  it('ignores a mouse-only sequence so a later touch pair still works', () => {
    const scroll = new StudioTouchScroll();
    scroll.begin({ ...touch(3), pointerType: 'mouse' }, true);
    scroll.begin(touch(1), true);
    scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it('does not promote a surviving finger or a replacement pair after one lift', () => {
    const scroll = pair();
    scroll.end(2);
    expect(scroll.move(touch(1, 140))).toBeNull();
    scroll.begin(touch(3), true);
    expect(scroll.move(touch(3, 140))).toBeNull();
    scroll.end(1); scroll.end(3);
    scroll.begin(touch(1), true); scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it('blocks a third finger until every contact is lifted', () => {
    const scroll = pair();
    scroll.begin(touch(3), true);
    scroll.end(3);
    expect(scroll.move(touch(1, 150))).toBeNull();
    scroll.end(1); scroll.end(2);
    scroll.begin(touch(1), true); scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it('retains a cancel latch until all known contacts end', () => {
    const scroll = pair();
    scroll.cancel();
    scroll.end(2);
    scroll.begin(touch(3), true);
    expect(scroll.move(touch(1, 150))).toBeNull();
    scroll.end(1); scroll.end(3);
    scroll.begin(touch(1), true); scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it('abandons lost contacts on blur/unmount, allowing a fresh gesture', () => {
    const scroll = pair();
    scroll.abandon();
    scroll.begin(touch(1), true); scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it('does not cancel a pair for an unrelated pointerup', () => {
    const scroll = pair();
    scroll.end(99);
    expect(scroll.move(touch(1, 180))).toBe(10);
  });

  it.each([NaN, Infinity, -Infinity])('rejects non-finite coordinates %s without later jumping', (invalid) => {
    const scroll = pair();
    expect(scroll.move(touch(1, invalid))).toBeNull();
    expect(scroll.move(touch(1, 180))).toBeNull();
    scroll.abandon();
    scroll.begin(touch(1, invalid), true); scroll.begin(touch(2), true);
    expect(scroll.move(touch(1, 180))).toBeNull();
  });

  it('bounds coalesced coordinate jumps and does not replay clipped distance', () => {
    const scroll = pair();
    expect(scroll.move(touch(1, -1000))).toBe(STUDIO_TOUCH_SCROLL_MAX_DELTA);
    expect(scroll.move(touch(1, -1000))).toBe(0);
  });

  it('preserves the orbit cancel/click latch through a pair scroll and all releases', () => {
    const scroll = new StudioTouchScroll();
    const orbit = new StudioDragGesture();
    const first = touch(1);
    scroll.begin(first, true); orbit.trackContact(first); orbit.begin(first, true);
    scroll.move(touch(1, 180)); orbit.move(touch(1, 180));
    const view = { ...orbit.view };
    const second = touch(2, 180);
    scroll.begin(second, true); orbit.trackContact(second); orbit.begin(second, true);
    expect(orbit.hasGesture).toBe(false);
    expect(scroll.move(touch(1, 150))).toBe(15);
    expect(orbit.move(touch(1, 150))).toBe(false);
    expect(orbit.view).toEqual(view);
    for (const id of [1, 2]) { scroll.end(id); orbit.end(id); expect(orbit.suppressClick()).toBe(true); }
    orbit.begin(touch(1), true);
    expect(orbit.suppressClick()).toBe(false);
  });
});

describe('scene-only scroll bounds', () => {
  it('clamps to the current scrollable extent', () => {
    expect(studioTouchScrollTop(100, 25, 800, 400)).toBe(125);
    expect(studioTouchScrollTop(390, 25, 800, 400)).toBe(400);
    expect(studioTouchScrollTop(5, -25, 800, 400)).toBe(0);
    expect(studioTouchScrollTop(0, 25, 300, 400)).toBe(0);
  });
  it('never writes non-finite scroll positions', () => {
    expect(studioTouchScrollTop(100, NaN, 800, 400)).toBe(100);
    expect(studioTouchScrollTop(NaN, 25, 800, 400)).toBe(0);
    expect(studioTouchScrollTop(100, 25, Infinity, 400)).toBe(100);
  });
});
