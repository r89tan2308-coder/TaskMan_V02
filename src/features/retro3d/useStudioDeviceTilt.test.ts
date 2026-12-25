import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({
  cursor: 0, dirty: false,
  slots: [] as { value?: unknown; dependencies?: readonly unknown[]; cleanup?: () => void }[],
  pending: [] as (() => void)[]
}));
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    const slot = hooks.slots[index] ??= { value: initial };
    return [slot.value, (value: unknown) => {
      if (slot.value !== value) { slot.value = value; hooks.dirty = true; }
    }];
  },
  useRef: (initial: unknown) => {
    const slot = hooks.slots[hooks.cursor++] ??= { value: { current: initial } };
    return slot.value;
  },
  useEffect: (effect: () => void | (() => void), dependencies: readonly unknown[]) => {
    const slot = hooks.slots[hooks.cursor++] ??= {};
    if (!slot.dependencies || dependencies.some((value, index) => !Object.is(value, slot.dependencies?.[index]))) {
      slot.dependencies = dependencies;
      hooks.pending.push(() => { slot.cleanup?.(); slot.cleanup = effect() || undefined; });
    }
  }
}));

import { useStudioDeviceTilt } from './useStudioDeviceTilt';
import { createStudioDragInteraction } from './studioView';

class FakeNode {}
function harness() {
  const screenOrientation = Object.assign(new EventTarget(), { angle: 0 });
  const permission = vi.fn();
  const windowTarget = Object.assign(new EventTarget(), {
    isSecureContext: true,
    DeviceOrientationEvent: { requestPermission: permission },
    screen: { orientation: screenOrientation },
    setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    requestAnimationFrame: vi.fn()
  });
  const documentTarget = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('window', windowTarget);
  vi.stubGlobal('document', documentTarget);
  vi.stubGlobal('Node', FakeNode);
  const add = vi.spyOn(windowTarget, 'addEventListener');
  const remove = vi.spyOn(windowTarget, 'removeEventListener');
  const onStatusChange = vi.fn();
  const interaction = createStudioDragInteraction();
  const hostRef = { current: { contains: () => true } as unknown as HTMLElement };
  let enabled = true;
  let ready = true;
  let retryToken = 0;
  const render = (nextEnabled = enabled, nextReady = ready, nextRetryToken = retryToken) => {
    enabled = nextEnabled;
    ready = nextReady;
    retryToken = nextRetryToken;
    let result!: ReturnType<typeof useStudioDeviceTilt>;
    let runs = 0;
    do {
      hooks.cursor = 0;
      hooks.dirty = false;
      result = useStudioDeviceTilt(interaction, hostRef, ready, { enabled, onStatusChange, retryToken });
      while (hooks.pending.length) hooks.pending.shift()!();
      if (++runs > 10) throw new Error('Hook kept rendering while idle');
    } while (hooks.dirty);
    return result;
  };
  const sample = (beta: number | null, gamma: number | null) => {
    windowTarget.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma }));
    return render();
  };
  return { render, sample, windowTarget, documentTarget, interaction, onStatusChange, permission, add, remove, screenOrientation };
}
function unmount() {
  for (const slot of hooks.slots) slot.cleanup?.();
  hooks.slots = [];
  hooks.pending = [];
}
beforeEach(() => {
  hooks.cursor = 0;
  hooks.dirty = false;
  hooks.slots = [];
  hooks.pending = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Controlled scene sensor lifecycle', () => {
  it('never requests permission on mount, and starts only after an app-level grant', () => {
    const env = harness();
    expect(env.render(false)).toMatchObject({ enabled: false, status: 'idle' });
    expect(env.add.mock.calls.some(call => call[0] === 'deviceorientation')).toBe(false);
    expect(env.render(true)).toMatchObject({ enabled: true, status: 'calibrating' });
    expect(env.permission).not.toHaveBeenCalled();
    expect(env.add.mock.calls.some(call => call[0] === 'deviceorientation')).toBe(true);
  });

  it('calibrates without a jump, then moves on events with no idle RAF', () => {
    const env = harness();
    env.render();
    expect(env.sample(45, 0).status).toBe('active');
    expect(env.interaction.getView()).toEqual({ yaw: 0, pitch: 0 });
    vi.advanceTimersByTime(50);
    env.sample(65, -15);
    expect(env.interaction.getView().yaw).toBeGreaterThan(0);
    expect(env.interaction.getView().pitch).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(env.windowTarget.requestAnimationFrame).not.toHaveBeenCalled();
    expect(env.onStatusChange).toHaveBeenCalledWith('active');
  });

  it('reports missing readings but automatically accepts a late sensor without a remount', () => {
    const env = harness();
    env.render();
    env.sample(null, null);
    env.sample(NaN, Infinity);
    vi.advanceTimersByTime(6500);
    expect(env.render()).toMatchObject({ enabled: false, status: 'no-sensor' });
    expect(env.remove.mock.calls.some(call => call[0] === 'deviceorientation')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(env.sample(45, 0)).toMatchObject({ enabled: true, status: 'active' });
    vi.advanceTimersByTime(50);
    env.sample(65, -15);
    expect(env.interaction.getView().yaw).toBeGreaterThan(0);
    env.render(true, false);
    expect(env.render(true, true)).toMatchObject({ enabled: true, status: 'calibrating' });
    expect(env.permission).not.toHaveBeenCalled();
  });

  it('retries the existing scene when the app-level retry token changes', () => {
    const env = harness();
    env.render();
    vi.advanceTimersByTime(6500);
    expect(env.render().status).toBe('no-sensor');
    expect(env.render(true, true, 1).status).toBe('calibrating');
    expect(vi.getTimerCount()).toBe(1);
    env.sample(45, 0);
    expect(vi.getTimerCount()).toBe(0);
    expect(env.permission).not.toHaveBeenCalled();
  });

  it('recovers on Android visibility return even when no window focus event follows blur', () => {
    const env = harness();
    env.render();
    env.sample(45, 0);
    env.windowTarget.dispatchEvent(new Event('blur'));
    env.documentTarget.hidden = true;
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    env.documentTarget.hidden = false;
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(env.render().status).toBe('calibrating');
    env.sample(70, 10);
    vi.advanceTimersByTime(50);
    env.sample(80, -10);
    expect(env.interaction.getView().yaw).toBeGreaterThan(0);
  });

  it.each([['pagehide', 'pageshow', 'windowTarget'], ['freeze', 'resume', 'documentTarget']] as const)(
    'recovers from %s/%s without relying on blur/focus', (pause, resume, target) => {
      const env = harness();
      env.render();
      env.sample(45, 0);
      env[target].dispatchEvent(new Event(pause));
      vi.advanceTimersByTime(50);
      env.sample(65, -15);
      expect(env.interaction.getView()).toEqual({ yaw: 0, pitch: 0 });
      expect(vi.getTimerCount()).toBe(0);
      env[target].dispatchEvent(new Event(resume));
      expect(env.render().status).toBe('calibrating');
      env.sample(65, -15);
      vi.advanceTimersByTime(50);
      env.sample(75, -25);
      expect(env.interaction.getView().yaw).toBeGreaterThan(0);
    }
  );

  it('recovers after repeated task dialogs and operation locks without duplicating listeners', () => {
    const env = harness();
    env.render();
    for (let cycle = 0; cycle < 4; cycle++) {
      env.sample(45, 0);
      env.render(false);
      env.sample(80, -30);
      env.render(true);
      env.sample(45, 0);
      vi.advanceTimersByTime(50);
      env.sample(55, -10);
    }
    expect(env.interaction.getView().yaw).toBeGreaterThan(0);
    expect(env.add.mock.calls.filter(call => call[0] === 'deviceorientation')).toHaveLength(5);
    expect(env.remove.mock.calls.filter(call => call[0] === 'deviceorientation')).toHaveLength(4);
    expect(env.permission).not.toHaveBeenCalled();
  });

  it('pauses hidden and blurred scenes and recalibrates on their return', () => {
    const env = harness();
    env.render();
    env.sample(45, 0);
    vi.advanceTimersByTime(50);
    env.sample(65, -15);
    const before = { ...env.interaction.getView() };
    env.documentTarget.hidden = true;
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    env.sample(100, 70);
    expect(env.interaction.getView()).toEqual(before);
    env.documentTarget.hidden = false;
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    env.sample(100, 70);
    expect(env.interaction.getView()).toEqual(before);
    env.windowTarget.dispatchEvent(new Event('blur'));
    expect(vi.getTimerCount()).toBe(0);
    env.windowTarget.dispatchEvent(new Event('focus'));
    expect(env.render().status).toBe('calibrating');
  });

  it('removes timers/listeners on disable and unmount without changing saved settings', () => {
    const env = harness();
    env.render();
    expect(vi.getTimerCount()).toBe(1);
    expect(env.render(false)).toMatchObject({ enabled: false, status: 'idle' });
    expect(vi.getTimerCount()).toBe(0);
    env.render(true);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    const before = env.interaction.getView();
    env.windowTarget.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta: 90, gamma: 45 }));
    expect(env.interaction.getView()).toBe(before);
    expect(env.onStatusChange).toHaveBeenLastCalledWith('idle');
    expect(env.permission).not.toHaveBeenCalled();
  });

  it('stays paused during native scrolling after pointercancel, then resumes after touchend', () => {
    const env = harness();
    env.render();
    env.sample(45, 0);
    const target = new FakeNode();
    const pointer = (type: string) => {
      const event = Object.assign(new Event(type), { pointerId: 1 });
      Object.defineProperty(event, 'target', { value: target });
      env.windowTarget.dispatchEvent(event);
    };
    const touch = (type: string) => env.windowTarget.dispatchEvent(Object.assign(new Event(type), {
      changedTouches: [{ identifier: 1, target }]
    }));
    pointer('pointerdown');
    touch('touchstart');
    pointer('pointercancel');
    vi.advanceTimersByTime(50);
    env.sample(65, -15);
    expect(env.interaction.getView()).toEqual({ yaw: 0, pitch: 0 });
    touch('touchend');
    env.sample(65, -15);
    vi.advanceTimersByTime(50);
    env.sample(75, -25);
    expect(env.interaction.getView().yaw).toBeGreaterThan(0);
    expect(env.interaction.getView().pitch).toBeGreaterThan(0);
    expect(env.add.mock.calls.filter(call => call[0] === 'deviceorientation')).toHaveLength(1);
  });
});
