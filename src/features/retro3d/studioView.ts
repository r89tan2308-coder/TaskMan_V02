/** Shared, deterministic projection and gesture rules for the Studio desk. */
export interface StudioViewAngles { yaw: number; pitch: number }
export interface StudioViewPointer {
  pointerId: number;
  pointerType: string;
  button: number;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
}

export const STUDIO_VIEW_LIMITS = Object.freeze({
  minYaw: -22,
  maxYaw: 22,
  minPitch: -12,
  maxPitch: 24,
  dragThreshold: 7,
  degreesPerPixel: 0.065
});
export const STUDIO_VIEW_DEPTH = 2;
const radians = (degrees: number) => degrees * Math.PI / 180;
const finite = (value: number, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, finite(value)));

export function clampStudioView(view: StudioViewAngles): StudioViewAngles {
  return {
    yaw: clamp(view.yaw, STUDIO_VIEW_LIMITS.minYaw, STUDIO_VIEW_LIMITS.maxYaw),
    pitch: clamp(view.pitch, STUDIO_VIEW_LIMITS.minPitch, STUDIO_VIEW_LIMITS.maxPitch)
  };
}

export function studioViewPosition(view: StudioViewAngles, distance = 30): [number, number, number] {
  const angles = clampStudioView(view);
  const yaw = radians(angles.yaw);
  const pitch = radians(angles.pitch);
  const radius = Math.max(1, finite(distance, 30));
  return [radius * Math.sin(yaw) * Math.cos(pitch), radius * Math.sin(pitch), radius * Math.cos(yaw) * Math.cos(pitch)];
}

/** Exact screen-aligned bounds of a centered box viewed by the orbit camera. */
export function projectStudioBounds(width: number, height: number, depth: number, view: StudioViewAngles) {
  const { yaw, pitch } = clampStudioView(view);
  const y = radians(Math.abs(yaw));
  const p = radians(Math.abs(pitch));
  const w = Math.max(0, finite(width));
  const h = Math.max(0, finite(height));
  const d = Math.max(0, finite(depth));
  return {
    width: w * Math.cos(y) + d * Math.sin(y),
    height: h * Math.cos(p) + (w * Math.sin(y) + d * Math.cos(y)) * Math.sin(p)
  };
}

/**
 * Fit the entire permitted orbit envelope once, never the current angle.
 * That keeps zoom stable while dragging and includes the raised keys' thickness.
 */
export function studioViewEnvelope(width: number, height: number, depth = STUDIO_VIEW_DEPTH) {
  const w = Math.max(0.01, finite(width, 17));
  const h = Math.max(0.01, finite(height, 10));
  const d = Math.max(0, finite(depth, STUDIO_VIEW_DEPTH));
  const maxYaw = radians(Math.max(Math.abs(STUDIO_VIEW_LIMITS.minYaw), STUDIO_VIEW_LIMITS.maxYaw));
  const maxPitch = radians(Math.max(Math.abs(STUDIO_VIEW_LIMITS.minPitch), STUDIO_VIEW_LIMITS.maxPitch));
  const horizontalPeak = Math.min(Math.atan2(d, w), maxYaw);
  const envelopeWidth = w * Math.cos(horizontalPeak) + d * Math.sin(horizontalPeak);
  const verticalYawPeak = Math.min(Math.atan2(w, d), maxYaw);
  const sideHeight = w * Math.sin(verticalYawPeak) + d * Math.cos(verticalYawPeak);
  const verticalPeak = Math.min(Math.atan2(sideHeight, h), maxPitch);
  const envelopeHeight = h * Math.cos(verticalPeak) + sideHeight * Math.sin(verticalPeak);
  return { width: envelopeWidth * 1.015, height: envelopeHeight * 1.015 };
}

export function fitStudioViewBounds(width: number, height: number, aspect: number, depth = STUDIO_VIEW_DEPTH) {
  const envelope = studioViewEnvelope(width, height, depth);
  return fitStudioViewEnvelope(envelope, aspect);
}

/** The canvas, camera and HTML/hit scales must use the same authored scene fit. */
export function fitStudioViewEnvelope(envelope: { width: number; height: number }, aspect: number) {
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : envelope.width / envelope.height;
  const fittedHeight = Math.max(envelope.height, envelope.width / ratio);
  return { width: fittedHeight * ratio, height: fittedHeight };
}

/** Pointer gestures retain a movement latch, even if a drag returns to its origin. */
export class StudioDragGesture {
  view: StudioViewAngles = { yaw: 0, pitch: 0 };
  dragging = false;
  private interactionBlocked = false;
  private blockedClick = false;
  private contacts = new Set<number>();
  private touchBlocked = false;
  private start: { pointer: StudioViewPointer; view: StudioViewAngles; taskScrollOrigin?: number; taskScrollTop?: number } | null = null;

  get pointerId() { return this.start?.pointer.pointerId ?? null; }
  get taskScrollTop() { return this.start?.taskScrollTop; }
  get hasGesture() { return this.start !== null; }
  get hasTouchContacts() { return this.contacts.size > 0; }
  get multiTouchBlocked() { return this.touchBlocked; }
  get blocked() { return this.interactionBlocked; }
  suppressClick = () => this.interactionBlocked || this.blockedClick || this.dragging || this.touchBlocked;

  setBlocked(blocked: boolean) {
    if (this.interactionBlocked === blocked) return;
    this.interactionBlocked = blocked;
    if (blocked) { this.abandonPointers(); this.blockedClick = true; }
  }

  /** Track contacts across the window, including a second finger outside Canvas. */
  trackContact(pointer: Pick<StudioViewPointer, 'pointerId' | 'pointerType' | 'isPrimary' | 'button'>) {
    if (this.interactionBlocked) return;
    if (!['touch', 'pen'].includes(pointer.pointerType) || pointer.button !== 0) return;
    this.contacts.add(pointer.pointerId);
    if (this.contacts.size > 1 || !pointer.isPrimary) {
      this.touchBlocked = true;
      this.cancel();
    }
  }

  begin(pointer: StudioViewPointer, touchDragEnabled = false, taskScrollOrigin?: number) {
    if (this.interactionBlocked) return false;
    const contact = pointer.pointerType === 'touch' || pointer.pointerType === 'pen';
    if (touchDragEnabled && contact) {
      this.trackContact(pointer);
      if (this.touchBlocked) return false;
    }
    if (!pointer.isPrimary || pointer.button !== 0) return false;
    if (pointer.pointerType === 'mouse' && this.hasTouchContacts) {
      this.blockedClick = true;
      return false;
    }
    this.blockedClick = false;
    // Default mode deliberately keeps native scrolling and existing taps.
    if (pointer.pointerType !== 'mouse' && !(contact && touchDragEnabled)) return false;
    // Native PointerEvent fields are prototype accessors, not enumerable own
    // properties. Object spread silently loses the origin and pointer id.
    this.start = {
      pointer: {
        pointerId: pointer.pointerId,
        pointerType: pointer.pointerType,
        button: pointer.button,
        isPrimary: pointer.isPrimary,
        clientX: pointer.clientX,
        clientY: pointer.clientY
      },
      view: { ...this.view },
      taskScrollOrigin
    };
    this.dragging = false;
    return true;
  }

  move(pointer: Pick<StudioViewPointer, 'pointerId' | 'clientX' | 'clientY'>) {
    if (this.interactionBlocked) return false;
    if (this.touchBlocked || !this.start || pointer.pointerId !== this.start.pointer.pointerId) return false;
    const dx = finite(pointer.clientX - this.start.pointer.clientX);
    const dy = finite(pointer.clientY - this.start.pointer.clientY);
    if (!this.dragging && Math.hypot(dx, dy) < STUDIO_VIEW_LIMITS.dragThreshold) return false;
    // Lock the axis once. A vertical drag on the cards must never turn into
    // an orbit (or a completion tap) if the pointer later drifts sideways.
    if (!this.dragging && Math.abs(dx) >= Math.abs(dy)) this.start.taskScrollOrigin = undefined;
    this.dragging = true;
    this.blockedClick = true;
    if (this.start.taskScrollOrigin !== undefined) {
      this.start.taskScrollTop = this.start.taskScrollOrigin - dy;
      return true;
    }
    this.view = clampStudioView({
      yaw: this.start.view.yaw - dx * STUDIO_VIEW_LIMITS.degreesPerPixel,
      pitch: this.start.view.pitch + dy * STUDIO_VIEW_LIMITS.degreesPerPixel
    });
    return true;
  }

  end(pointerId?: number) {
    const endingId = pointerId ?? this.start?.pointer.pointerId;
    if (endingId !== undefined) this.contacts.delete(endingId);
    // The blocked click latch remains until a fresh, valid primary pointerdown.
    if (this.contacts.size === 0) this.touchBlocked = false;
    if (!this.start || (pointerId !== undefined && pointerId !== this.start.pointer.pointerId)) return false;
    const wasDragging = this.dragging;
    this.start = null;
    this.dragging = false;
    return wasDragging;
  }

  cancel(forceClickBlock = false) {
    // A canceled press is never a valid button click, even before the threshold.
    if (forceClickBlock || this.start || this.hasTouchContacts) this.blockedClick = true;
    this.start = null;
    this.dragging = false;
  }

  /** Blur, hidden documents and unmount may never deliver their pointerups. */
  abandonPointers() {
    this.cancel();
    this.contacts.clear();
    this.touchBlocked = false;
  }

  reset() {
    this.cancel();
    this.view = { yaw: 0, pitch: 0 };
  }
}

/** Shared outside-Canvas view control; notifications never install a RAF loop. */
export function createStudioDragInteraction() {
  const gesture = new StudioDragGesture();
  const listeners = new Set<() => void>();
  const cancelListeners = new Set<() => void>();
  const viewListeners = new Set<(view: Readonly<StudioViewAngles>) => void>();
  const resetListeners = new Set<() => void>();
  let publishedView = gesture.view;
  const publishView = () => {
    const view = gesture.view;
    if (view.yaw === publishedView.yaw && view.pitch === publishedView.pitch) return;
    publishedView = view;
    viewListeners.forEach((listener) => listener(view));
  };
  const notify = () => { listeners.forEach((listener) => listener()); publishView(); };
  const cancel = () => {
    cancelListeners.forEach((listener) => listener());
    gesture.cancel();
    notify();
  };
  return {
    gesture,
    getBlocked: () => gesture.blocked,
    setBlocked: (blocked: boolean) => {
      if (gesture.blocked === blocked) return;
      gesture.setBlocked(blocked);
      if (blocked) cancelListeners.forEach((listener) => listener());
      notify();
    },
    suppressClick: gesture.suppressClick,
    getDragging: () => gesture.dragging,
    getView: (): Readonly<StudioViewAngles> => gesture.view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onCancel: (listener: () => void) => { cancelListeners.add(listener); return () => { cancelListeners.delete(listener); }; },
    subscribeView: (listener: (view: Readonly<StudioViewAngles>) => void) => {
      viewListeners.add(listener); return () => { viewListeners.delete(listener); };
    },
    onViewReset: (listener: () => void) => { resetListeners.add(listener); return () => { resetListeners.delete(listener); }; },
    applyExternalView: (view: StudioViewAngles) => {
      if (gesture.blocked || gesture.hasGesture || gesture.hasTouchContacts) return false;
      const next = clampStudioView(view);
      if (next.yaw === gesture.view.yaw && next.pitch === gesture.view.pitch) return false;
      gesture.view = next;
      publishView();
      return true;
    },
    resetView: () => {
      cancel();
      gesture.reset();
      notify();
      resetListeners.forEach((listener) => listener());
    },
    cancel,
    notify
  };
}
