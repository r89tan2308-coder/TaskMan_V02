import { describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { canvasPointer } from './studioLayout';
import { clampStudioView, createStudioDragInteraction, fitStudioViewBounds, projectStudioBounds, StudioDragGesture, studioViewPosition, studioViewEnvelope } from './studioView';

const pointer = (clientX = 100, clientY = 100, pointerId = 1) => ({
  clientX, clientY, pointerId, pointerType: 'mouse', button: 0, isPrimary: true
});
const touch = (pointerId = 1, isPrimary = true, clientX = 100, clientY = 100) => ({
  ...pointer(clientX, clientY, pointerId), pointerType: 'touch', isPrimary
});

describe('Studio bounded camera projection', () => {
  it('starts frontal and limits the orbit to small readable angles', () => {
    expect(studioViewPosition({ yaw: 0, pitch: 0 })).toEqual([0, 0, 30]);
    expect(clampStudioView({ yaw: 900, pitch: -100 })).toEqual({ yaw: 22, pitch: -12 });
    expect(clampStudioView({ yaw: -900, pitch: 100 })).toEqual({ yaw: -22, pitch: 24 });
    expect(clampStudioView({ yaw: NaN, pitch: Infinity })).toEqual({ yaw: 0, pitch: 0 });
  });

  it.each([[17, 10.5], [12.8, 11.7], [6.6, 15.7], [6.6, 22]])('fits all eight volume corners throughout the %ix%i board orbit', (width, height) => {
    const envelope = studioViewEnvelope(width, height);
    const fit = fitStudioViewBounds(width, height, envelope.width / envelope.height, 2);
    const camera = new OrthographicCamera(-fit.width / 2, fit.width / 2, fit.height / 2, -fit.height / 2, 0.1, 100);
    for (let yaw = -22; yaw <= 22; yaw += 1) {
      for (let pitch = -12; pitch <= 24; pitch += 1) {
        camera.position.set(...studioViewPosition({ yaw, pitch }));
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld(true);
        for (const x of [-width / 2, width / 2]) for (const y of [-height / 2, height / 2]) for (const z of [-1, 1]) {
          const point = new Vector3(x, y, z).project(camera);
          expect(Math.abs(point.x)).toBeLessThan(1);
          expect(Math.abs(point.y)).toBeLessThan(1);
        }
        const projected = projectStudioBounds(width, height, 2, { yaw, pitch });
        expect(projected.width).toBeLessThan(fit.width);
        expect(projected.height).toBeLessThan(fit.height);
      }
    }
  });

  it('preserves the real canvas aspect and uses an angle-independent zoom envelope', () => {
    for (const aspect of [0.3, 0.7, 1, 1.7, 2.5]) {
      const fit = fitStudioViewBounds(17, 10, aspect);
      expect(fit.width / fit.height).toBeCloseTo(aspect, 12);
      expect(fit).toEqual(fitStudioViewBounds(17, 10, aspect));
    }
    expect(fitStudioViewBounds(NaN, 0, 0).width).toBeGreaterThan(0);
  });

  it('raycasts the visual key position after an orbit, scroll, and CSS canvas offset', () => {
    const bounds = { left: 137, top: -285, width: 920, height: 547 };
    const fit = fitStudioViewBounds(17, 10.1, bounds.width / bounds.height);
    const camera = new OrthographicCamera(-fit.width / 2, fit.width / 2, fit.height / 2, -fit.height / 2, 0.1, 100);
    const raycaster = new Raycaster();
    const key = new Vector3(-5.3, 2.4, 0.95);
    for (const view of [{ yaw: 0, pitch: 0 }, { yaw: 22, pitch: 24 }, { yaw: -22, pitch: -12 }]) {
      camera.position.set(...studioViewPosition(view));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      const projected = key.clone().project(camera);
      const pointer = canvasPointer(
        bounds.left + (projected.x + 1) * bounds.width / 2,
        bounds.top + (1 - projected.y) * bounds.height / 2,
        bounds
      );
      raycaster.setFromCamera(new Vector2(pointer.x, pointer.y), camera);
      const hit = raycaster.ray.intersectPlane(new Plane(new Vector3(0, 0, 1), -key.z), new Vector3());
      expect(hit).not.toBeNull();
      expect(hit!.distanceTo(key)).toBeLessThan(1e-10);
    }
  });
});

describe('Studio drag intent and click safety', () => {
  it.each(['mouse', 'touch', 'pen'])('scrolls the cards vertically with %s and keeps horizontal orbit', pointerType => {
    const gesture = new StudioDragGesture();
    const start = { ...pointer(), pointerType };
    gesture.begin(start, true, 80);
    expect(gesture.move(pointer(103, 96))).toBe(false);
    expect(gesture.taskScrollTop).toBeUndefined();
    gesture.move(pointer(103, 60));
    expect(gesture.taskScrollTop).toBe(120);
    gesture.move(pointer(300, 75));
    expect(gesture.taskScrollTop).toBe(105);
    expect(gesture.view).toEqual({ yaw: 0, pitch: 0 });
    gesture.end();
    expect(gesture.taskScrollTop).toBeUndefined();
    expect(gesture.suppressClick()).toBe(true);
    gesture.begin(start, true, 105);
    gesture.move(pointer(125, 99));
    gesture.move(pointer(125, 25));
    expect(gesture.taskScrollTop).toBeUndefined();
    expect(gesture.view.yaw).toBeLessThan(0);
    gesture.cancel();
    expect(gesture.taskScrollTop).toBeUndefined();
  });

  it('blocks mouse/touch gestures for overlays without losing the last view', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(pointer()); gesture.move(pointer(240, 180));
    const view = { ...gesture.view };
    gesture.setBlocked(true);
    expect(gesture.hasGesture).toBe(false);
    expect(gesture.dragging).toBe(false);
    expect(gesture.suppressClick()).toBe(true);
    expect(gesture.begin(pointer(300, 250))).toBe(false);
    expect(gesture.begin(touch(), true)).toBe(false);
    gesture.trackContact(touch());
    expect(gesture.hasTouchContacts).toBe(false);
    expect(gesture.move(pointer(500, 500))).toBe(false);
    expect(gesture.view).toEqual(view);
    gesture.setBlocked(false);
    expect(gesture.suppressClick()).toBe(true); // The overlay-closing release cannot click through.
    expect(gesture.begin(pointer(100, 100))).toBe(true);
    expect(gesture.move(pointer(200, 100))).toBe(true);
    expect(gesture.view.yaw).toBeCloseTo(view.yaw - 6.5);
  });
  it('pauses external tilt and cancels captures once, then resumes at the same angle', () => {
    const interaction = createStudioDragInteraction();
    const cancel = vi.fn();
    interaction.onCancel(cancel);
    interaction.applyExternalView({ yaw: 8, pitch: 4 });
    interaction.setBlocked(true);
    interaction.setBlocked(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(interaction.getBlocked()).toBe(true);
    expect(interaction.applyExternalView({ yaw: -10, pitch: 20 })).toBe(false);
    expect(interaction.getView()).toEqual({ yaw: 8, pitch: 4 });
    interaction.setBlocked(false);
    expect(interaction.getView()).toEqual({ yaw: 8, pitch: 4 });
    expect(interaction.applyExternalView({ yaw: 9, pitch: 5 })).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it('copies native event prototype accessors explicitly instead of spreading the event', () => {
    const origin = pointer();
    const prototype = Object.fromEntries(Object.entries(origin).map(([key, value]) => [key, { get: () => value }]));
    const nativeLike = Object.create(Object.defineProperties({}, prototype)) as typeof origin;
    expect(Object.keys(nativeLike)).toEqual([]);
    const gesture = new StudioDragGesture();
    expect(gesture.begin(nativeLike)).toBe(true);
    expect(gesture.pointerId).toBe(1);
    expect(gesture.move(pointer(300, 240))).toBe(true);
    expect(gesture.view).toEqual({ yaw: -13, pitch: 9.1 });
    expect(gesture.end(1)).toBe(true);
    expect(gesture.suppressClick()).toBe(true);
  });

  it('keeps an ordinary click and slight hand motion unchanged', () => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin(pointer())).toBe(true);
    expect(gesture.move(pointer(104, 103))).toBe(false);
    expect(gesture.end(1)).toBe(false);
    expect(gesture.suppressClick()).toBe(false);
    expect(gesture.view).toEqual({ yaw: 0, pitch: 0 });
  });

  it('latches a drag even when the pointer returns to the original button', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(pointer());
    gesture.move(pointer(180, 160));
    expect(gesture.dragging).toBe(true);
    gesture.move(pointer());
    gesture.end(1);
    expect(gesture.view).toEqual({ yaw: 0, pitch: 0 });
    expect(gesture.suppressClick()).toBe(true);
    gesture.begin(pointer());
    gesture.end(1);
    expect(gesture.suppressClick()).toBe(false);
  });

  it('clamps huge drags and resumes from the current view on subsequent drags', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(pointer());
    gesture.move(pointer(-10000, 10000));
    gesture.end(1);
    expect(gesture.view).toEqual({ yaw: 22, pitch: 24 });
    gesture.begin(pointer());
    gesture.move(pointer(200, 0));
    expect(gesture.view).toEqual({ yaw: 15.5, pitch: 17.5 });
  });

  it('does not commandeer touch scrolling, stylus input, right buttons, or secondary pointers', () => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin({ ...pointer(), pointerType: 'touch' })).toBe(false);
    expect(gesture.begin({ ...pointer(), pointerType: 'pen' })).toBe(false);
    expect(gesture.begin({ ...pointer(), button: 2 })).toBe(false);
    expect(gesture.begin({ ...pointer(), isPrimary: false })).toBe(false);
    expect(gesture.move(pointer(300, 300))).toBe(false);
    expect(gesture.view).toEqual({ yaw: 0, pitch: 0 });
  });

  it('ignores unrelated pointer releases and safely cancels a lost/blurred press', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(pointer());
    expect(gesture.move(pointer(200, 200, 2))).toBe(false);
    expect(gesture.end(2)).toBe(false);
    expect(gesture.hasGesture).toBe(true);
    gesture.cancel();
    expect(gesture.hasGesture).toBe(false);
    expect(gesture.suppressClick()).toBe(true);
  });

  it('reset returns a moved camera frontal without making the canceled release clickable', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(pointer());
    gesture.move(pointer(200, 200));
    gesture.reset();
    expect(gesture.dragging).toBe(false);
    expect(gesture.view).toEqual({ yaw: 0, pitch: 0 });
    expect(gesture.suppressClick()).toBe(true);
  });
});

describe('Studio opt-in touch and stylus orbit', () => {
  it.each(['touch', 'pen'])('keeps native %s scrolling/taps untouched until touch orbit is enabled', (pointerType) => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin({ ...touch(), pointerType })).toBe(false);
    expect(gesture.hasTouchContacts).toBe(false);
    expect(gesture.move(touch(1, true, 200, 200))).toBe(false);
    expect(gesture.suppressClick()).toBe(false);
  });

  it.each(['touch', 'pen'])('allows a normal %s tap inside the opted-in view', (pointerType) => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin({ ...touch(), pointerType }, true)).toBe(true);
    expect(gesture.move(touch(1, true, 104, 103))).toBe(false);
    expect(gesture.end(1)).toBe(false);
    expect(gesture.hasTouchContacts).toBe(false);
    expect(gesture.suppressClick()).toBe(false);
  });

  it.each(['touch', 'pen'])('orbits both axes with primary %s and suppresses its release click', (pointerType) => {
    const gesture = new StudioDragGesture();
    gesture.begin({ ...touch(), pointerType }, true);
    expect(gesture.move(touch(1, true, 200, 180))).toBe(true);
    expect(gesture.view).toEqual({ yaw: -6.5, pitch: 5.2 });
    expect(gesture.end(1)).toBe(true);
    expect(gesture.suppressClick()).toBe(true);
    expect(gesture.hasTouchContacts).toBe(false);
  });

  it('cancels on a second finger, drains every contact, and never promotes a remaining finger', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(touch(), true);
    gesture.move(touch(1, true, 180, 180));
    const before = { ...gesture.view };
    expect(gesture.begin(touch(2, false), true)).toBe(false);
    expect(gesture.hasGesture).toBe(false);
    expect(gesture.dragging).toBe(false);
    expect(gesture.multiTouchBlocked).toBe(true);
    expect(gesture.suppressClick()).toBe(true);
    gesture.end(1);
    expect(gesture.move(touch(2, false, 500, 500))).toBe(false);
    expect(gesture.begin(touch(3, false), true)).toBe(false);
    gesture.end(2);
    expect(gesture.multiTouchBlocked).toBe(true);
    gesture.end(3);
    expect(gesture.multiTouchBlocked).toBe(false);
    expect(gesture.view).toEqual(before);
    expect(gesture.suppressClick()).toBe(true);
    expect(gesture.begin(touch(4), true)).toBe(true);
    gesture.end(4);
    expect(gesture.suppressClick()).toBe(false);
  });

  it('also notices a second finger that starts outside the canvas', () => {
    const gesture = new StudioDragGesture();
    gesture.trackContact(touch()); // ownerWindow sees the same first down
    gesture.begin(touch(), true);
    expect(gesture.hasGesture).toBe(true);
    gesture.trackContact(touch(2, false)); // no canvas begin for this pointer
    expect(gesture.hasGesture).toBe(false);
    expect(gesture.multiTouchBlocked).toBe(true);
    gesture.end(2);
    expect(gesture.multiTouchBlocked).toBe(true);
    gesture.end(1);
    expect(gesture.multiTouchBlocked).toBe(false);
  });

  it('rejects a secondary finger first observed after the view mounted mid-gesture', () => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin(touch(2, false), true)).toBe(false);
    expect(gesture.multiTouchBlocked).toBe(true);
    gesture.end(2);
    expect(gesture.begin(touch(3, false), true)).toBe(false);
    gesture.end(3);
    expect(gesture.begin(touch(4, true), true)).toBe(true);
  });

  it('blocks a canceled touch even before it crosses the drag threshold', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(touch(), true);
    gesture.cancel(true);
    gesture.end(1);
    expect(gesture.suppressClick()).toBe(true);
    expect(gesture.move(touch(1, true, 200, 200))).toBe(false);
    expect(gesture.hasGesture).toBe(false);
  });

  it('can suppress a native scroll cancellation even when touch orbit was off', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(touch());
    gesture.cancel(true);
    expect(gesture.suppressClick()).toBe(true);
    gesture.begin(touch(2));
    expect(gesture.suppressClick()).toBe(false);
  });

  it('clears stuck contacts on blur/hidden/unmount while retaining the canceled click latch', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(touch(), true);
    gesture.begin(touch(2, false), true);
    gesture.abandonPointers();
    expect(gesture.hasTouchContacts).toBe(false);
    expect(gesture.multiTouchBlocked).toBe(false);
    expect(gesture.suppressClick()).toBe(true);
    expect(gesture.begin(touch(3), true)).toBe(true);
  });

  it('blocks mouse compatibility events while a touch series is still down', () => {
    const gesture = new StudioDragGesture();
    gesture.begin(touch(), true);
    gesture.cancel();
    expect(gesture.begin(pointer(100, 100, 5), true)).toBe(false);
    expect(gesture.suppressClick()).toBe(true);
    gesture.end(1);
    expect(gesture.begin(pointer(100, 100, 5), true)).toBe(true);
  });

  it('does not treat a pen barrel-button press as a primary orbit contact', () => {
    const gesture = new StudioDragGesture();
    expect(gesture.begin({ ...touch(), pointerType: 'pen', button: 2 }, true)).toBe(false);
    expect(gesture.hasTouchContacts).toBe(false);
  });
});

describe('Studio external sensor view contract', () => {
  it('clamps external angles and publishes only actual changes', () => {
    const interaction = createStudioDragInteraction();
    const changed = vi.fn();
    interaction.subscribeView(changed);
    expect(interaction.applyExternalView({ yaw: 30, pitch: 90 })).toBe(true);
    expect(interaction.getView()).toEqual({ yaw: 22, pitch: 24 });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(interaction.applyExternalView({ yaw: 30, pitch: 90 })).toBe(false);
    interaction.notify();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('does not steal the camera during a press, drag, or canceled multitouch series', () => {
    const interaction = createStudioDragInteraction();
    interaction.gesture.begin(pointer());
    expect(interaction.applyExternalView({ yaw: 4, pitch: 3 })).toBe(false);
    interaction.gesture.move(pointer(150, 150));
    expect(interaction.applyExternalView({ yaw: 4, pitch: 3 })).toBe(false);
    interaction.gesture.end(1);
    interaction.gesture.begin(touch(), true);
    interaction.gesture.begin(touch(2, false), true);
    expect(interaction.gesture.hasGesture).toBe(false);
    expect(interaction.applyExternalView({ yaw: 4, pitch: 3 })).toBe(false);
    interaction.gesture.end(1);
    expect(interaction.applyExternalView({ yaw: 4, pitch: 3 })).toBe(false);
    interaction.gesture.end(2);
    expect(interaction.applyExternalView({ yaw: 4, pitch: 3 })).toBe(true);
  });

  it('publishes manual drag changes through the same view subscription', () => {
    const interaction = createStudioDragInteraction();
    const changed = vi.fn();
    interaction.subscribeView(changed);
    interaction.gesture.begin(pointer());
    interaction.gesture.move(pointer(180, 160));
    interaction.notify();
    expect(changed).toHaveBeenCalledWith({ yaw: -5.2, pitch: 3.9000000000000004 });
    interaction.notify();
    interaction.gesture.end(1);
    interaction.notify();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('notifies sensor calibration on every explicit reset, including an already-frontal view', () => {
    const interaction = createStudioDragInteraction();
    const reset = vi.fn();
    const changed = vi.fn();
    interaction.onViewReset(reset);
    interaction.subscribeView(changed);
    interaction.applyExternalView({ yaw: 5, pitch: 4 });
    interaction.resetView();
    expect(interaction.getView()).toEqual({ yaw: 0, pitch: 0 });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(reset).toHaveBeenCalledTimes(1);
    interaction.resetView();
    expect(reset).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('reset cancels a held press without making its release clickable', () => {
    const interaction = createStudioDragInteraction();
    interaction.gesture.begin(touch(), true);
    interaction.resetView();
    expect(interaction.gesture.hasGesture).toBe(false);
    expect(interaction.suppressClick()).toBe(true);
    expect(interaction.applyExternalView({ yaw: 2, pitch: 2 })).toBe(false);
    interaction.gesture.end(1);
    expect(interaction.applyExternalView({ yaw: 2, pitch: 2 })).toBe(true);
  });

  it('unsubscribes camera and calibration listeners cleanly', () => {
    const interaction = createStudioDragInteraction();
    const changed = vi.fn();
    const reset = vi.fn();
    const stopView = interaction.subscribeView(changed);
    const stopReset = interaction.onViewReset(reset);
    stopView();
    stopReset();
    interaction.applyExternalView({ yaw: 5, pitch: 4 });
    interaction.resetView();
    expect(changed).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });
});
