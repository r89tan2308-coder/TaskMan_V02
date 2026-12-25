import { isStudioClick } from './studioLayout';

type TapPointer = { pointerId: number; clientX: number; clientY: number };

/** Consume a press on release, before touch pointer-out and compatibility click. */
export class StudioTap {
  private start: TapPointer | null = null;
  begin(pointer: TapPointer) {
    this.start = { pointerId: pointer.pointerId, clientX: pointer.clientX, clientY: pointer.clientY };
  }
  cancel = () => { this.start = null; };
  move(pointer: TapPointer) {
    if (this.start?.pointerId === pointer.pointerId && !this.withinTravel(pointer)) this.cancel();
  }
  private withinTravel(pointer: TapPointer) {
    return this.start !== null && isStudioClick(
      { x: this.start.clientX, y: this.start.clientY }, { x: pointer.clientX, y: pointer.clientY });
  }
  release(pointer: TapPointer) {
    if (this.start?.pointerId !== pointer.pointerId) return false;
    const accepted = this.withinTravel(pointer);
    this.cancel();
    return accepted;
  }
}
