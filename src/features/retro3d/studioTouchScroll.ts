/** Event-driven two-finger scrolling only for the opt-in touch-orbit surface. */
export const STUDIO_TOUCH_SCROLL_THRESHOLD = 7;
export const STUDIO_TOUCH_SCROLL_MAX_DELTA = 96;

export interface StudioScrollPointer {
  pointerId: number;
  pointerType: string;
  button: number;
  clientY: number;
}

/** Keep scrolling in the scene's own viewport, never the surrounding page. */
export function studioTouchScrollTop(top: number, delta: number, height: number, viewport: number) {
  if (![top, delta, height, viewport].every(Number.isFinite)) return Number.isFinite(top) ? top : 0;
  return Math.max(0, Math.min(Math.max(0, height - viewport), top + delta));
}

export class StudioTouchScroll {
  private contacts = new Map<number, { y: number }>();
  private blocked = false;
  private origin: number | null = null;
  private previous: number | null = null;
  private moved = false;

  /** Track the whole window; any outside contact or pen blocks this sequence. */
  begin(pointer: StudioScrollPointer, insideCanvas: boolean) {
    if (!['touch', 'pen'].includes(pointer.pointerType) || pointer.button !== 0) return;
    if (this.contacts.has(pointer.pointerId)) return;
    this.contacts.set(pointer.pointerId, { y: pointer.clientY });
    if (!insideCanvas || pointer.pointerType !== 'touch' || !Number.isFinite(pointer.clientY) || this.contacts.size > 2) {
      this.cancel();
      return;
    }
    if (this.blocked || this.contacts.size !== 2) return;
    this.origin = this.centroid();
    this.previous = this.origin;
    this.moved = false;
  }

  /** Null means unowned; zero still owns the pair but has not moved far enough. */
  move(pointer: Pick<StudioScrollPointer, 'pointerId' | 'clientY'>): number | null {
    const contact = this.contacts.get(pointer.pointerId);
    if (!contact) return null;
    contact.y = pointer.clientY;
    if (!Number.isFinite(contact.y)) { this.cancel(); return null; }
    if (this.blocked || this.contacts.size !== 2 || this.origin === null || this.previous === null) return null;
    const center = this.centroid();
    if (!this.moved && Math.abs(center - this.origin) < STUDIO_TOUCH_SCROLL_THRESHOLD) return 0;
    this.moved = true;
    const delta = this.previous - center;
    this.previous = center;
    return Math.max(-STUDIO_TOUCH_SCROLL_MAX_DELTA, Math.min(STUDIO_TOUCH_SCROLL_MAX_DELTA, delta));
  }

  end(pointerId: number) {
    if (!this.contacts.delete(pointerId)) return;
    // A remaining finger is never promoted to a fresh scroll/one-finger drag.
    this.cancel();
  }

  cancel() {
    this.blocked = this.contacts.size > 0;
    this.origin = null;
    this.previous = null;
    this.moved = false;
  }

  /** Blur/unmount can omit pointerups. Unlike cancel, abandon forgets contacts. */
  abandon() {
    this.contacts.clear();
    this.cancel();
  }

  private centroid() {
    let sum = 0;
    for (const contact of this.contacts.values()) sum += contact.y;
    return sum / this.contacts.size;
  }
}
