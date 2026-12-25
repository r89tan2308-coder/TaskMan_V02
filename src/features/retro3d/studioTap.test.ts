import { describe, expect, it } from 'vitest';
import { StudioTap } from './studioTap';

const point = (clientX = 20, pointerId = 1) => ({ pointerId, clientX, clientY: 20 });
describe('Studio tap release', () => {
  it('accepts a slightly moving finger once before touch pointer-out', () => {
    const tap = new StudioTap();
    tap.begin(point());
    expect(tap.release(point(25))).toBe(true);
    tap.cancel(); // touch pointer-out before the compatibility click
    expect(tap.release(point(25))).toBe(false);
  });
  it('does not turn a scroll that returns to its origin into a tap', () => {
    const tap = new StudioTap();
    tap.begin(point());
    tap.move(point(45));
    expect(tap.release(point())).toBe(false);
  });
  it('rejects canceled presses and accepts the very next press', () => {
    const tap = new StudioTap();
    tap.begin(point());
    tap.cancel();
    expect(tap.release(point())).toBe(false);
    tap.begin(point());
    expect(tap.release(point())).toBe(true);
  });
  it('ignores another pointer release and checks the final movement', () => {
    const tap = new StudioTap();
    tap.begin(point());
    expect(tap.release(point(20, 2))).toBe(false);
    expect(tap.release(point(40))).toBe(false);
  });
});
