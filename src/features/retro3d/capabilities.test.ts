import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Retro3DCapabilityReport, Retro3DPerformancePolicy } from './types';

// A small effect/state harness tests event subscription and retry dependencies
// without adding a DOM emulator or mounting a real GPU renderer in unit tests.
const hook = vi.hoisted(() => ({
  state: undefined as unknown,
  dependencies: undefined as readonly unknown[] | undefined,
  pendingEffect: undefined as (() => void | (() => void)) | undefined
}));
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    if (hook.state === undefined) hook.state = initial;
    return [hook.state, (next: unknown) => { hook.state = next; }];
  },
  useEffect: (effect: () => void | (() => void), dependencies: readonly unknown[]) => {
    if (!hook.dependencies || dependencies.some((value, i) => !Object.is(value, hook.dependencies?.[i]))) {
      hook.pendingEffect = effect;
      hook.dependencies = dependencies;
    }
  }
}));

import { detectRetro3DCapabilities, useRetro3DCapabilities } from './capabilities';
import { probeStudioWebGL, STUDIO_WEBGL_CONTEXT_ATTRIBUTES } from './webglContext';

function context({ lost = false, extensionThrows = false, loseThrows = false } = {}) {
  const loseContext = vi.fn(() => { if (loseThrows) throw new Error('Lost during release'); });
  return {
    isContextLost: vi.fn(() => lost),
    getExtension: vi.fn((name: string) => {
      if (extensionThrows) throw new Error('Extension unavailable');
      return name === 'WEBGL_lose_context' ? { loseContext } : null;
    }),
    loseContext
  };
}

type MockContext = ReturnType<typeof context>;
type BrowserOptions = {
  memory?: number;
  cores?: number;
  saveData?: boolean;
  reducedMotion?: boolean;
  removeThrows?: boolean;
  createThrows?: boolean;
};

function browser(answers: (MockContext | null | Error)[], options: BrowserOptions = {}) {
  const canvases: { width: number; height: number; getContext: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }[] = [];
  const connection = Object.assign(new EventTarget(), { saveData: options.saveData ?? false });
  const motionQuery = Object.assign(new EventTarget(), { matches: options.reducedMotion ?? false });
  const windowTarget = Object.assign(new EventTarget(), { matchMedia: vi.fn(() => motionQuery) });
  const createElement = vi.fn((tag: string) => {
    expect(tag).toBe('canvas');
    if (options.createThrows) throw new Error('Canvas creation unavailable');
    const answer = answers.shift() ?? null;
    const canvas = {
      width: 300,
      height: 150,
      getContext: vi.fn((_type: string, _attributes: WebGLContextAttributes) => {
        expect(canvas.width).toBe(1);
        expect(canvas.height).toBe(1);
        if (answer instanceof Error) throw answer;
        return answer;
      }),
      remove: vi.fn(() => { if (options.removeThrows) throw new Error('Canvas already detached'); })
    };
    canvases.push(canvas);
    return canvas;
  });
  const documentTarget = Object.assign(new EventTarget(), { createElement, visibilityState: 'visible' });
  vi.stubGlobal('window', windowTarget);
  vi.stubGlobal('document', documentTarget);
  vi.stubGlobal('navigator', { deviceMemory: options.memory, hardwareConcurrency: options.cores, connection });
  return { canvases, createElement, connection, motionQuery, windowTarget, documentTarget };
}

let cleanup: (() => void) | undefined;
function renderHook(policy: Retro3DPerformancePolicy = {}, enabled = true, retryKey = 0) {
  useRetro3DCapabilities(policy, enabled, retryKey);
  if (hook.pendingEffect) {
    cleanup?.();
    const effect = hook.pendingEffect;
    hook.pendingEffect = undefined;
    cleanup = effect() || undefined;
  }
  return hook.state as Retro3DCapabilityReport;
}

beforeEach(() => {
  hook.state = undefined;
  hook.dependencies = undefined;
  hook.pendingEffect = undefined;
  cleanup = undefined;
});
afterEach(() => {
  cleanup?.();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Studio WebGL2 capability probe', () => {
  it('takes the one-canvas strict path when runtime-compatible WebGL2 is available', () => {
    const gl = context();
    const env = browser([gl], { memory: 8, cores: 8 });
    expect(detectRetro3DCapabilities()).toMatchObject({ checked: true, supported: true, webglVersion: 2, quality: 'high' });
    expect(env.canvases).toHaveLength(1);
    expect(env.canvases[0].getContext).toHaveBeenCalledWith('webgl2', {
      ...STUDIO_WEBGL_CONTEXT_ATTRIBUTES, failIfMajorPerformanceCaveat: true
    });
    expect(gl.loseContext).toHaveBeenCalledOnce();
    expect(env.canvases[0]).toMatchObject({ width: 0, height: 0 });
    expect(env.canvases[0].remove).toHaveBeenCalledOnce();
  });

  it('retries strict rejection with matching runtime settings on a fresh canvas, at low quality', () => {
    const env = browser([null, context()], { memory: 16, cores: 12 });
    expect(detectRetro3DCapabilities()).toMatchObject({
      supported: true, webglVersion: 2, quality: 'low', performanceCaveat: true
    });
    expect(env.canvases).toHaveLength(2);
    expect(env.canvases[0]).not.toBe(env.canvases[1]);
    expect(env.canvases[1].getContext).toHaveBeenCalledWith('webgl2', STUDIO_WEBGL_CONTEXT_ATTRIBUTES);
    expect(STUDIO_WEBGL_CONTEXT_ATTRIBUTES).toEqual({
      alpha: true, antialias: true, depth: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: false
    });
    expect(Object.isFrozen(STUDIO_WEBGL_CONTEXT_ATTRIBUTES)).toBe(true);
    for (const canvas of env.canvases) expect(canvas.remove).toHaveBeenCalledOnce();
  });

  it('handles a throwing strict getContext and still tries ordinary WebGL2', () => {
    browser([new Error('Strict driver refusal'), context()]);
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: true, performanceCaveat: true, quality: 'low' });
  });

  it('rejects genuine unavailability and releases every attempted canvas', () => {
    const env = browser([null, null, null, null]);
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: false, webglVersion: 0, fallbackReason: 'no-webgl' });
    expect(env.canvases.map(canvas => canvas.getContext.mock.calls[0][0])).toEqual(['webgl2', 'webgl2', 'webgl', 'experimental-webgl']);
    for (const canvas of env.canvases) expect(canvas.remove).toHaveBeenCalledOnce();
  });

  it.each(['webgl', 'experimental-webgl'])('never treats %s alone as a supported Three renderer', (version) => {
    browser(version === 'webgl' ? [null, null, context()] : [null, null, null, context()]);
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: false, webglVersion: 1, quality: 'low', fallbackReason: 'no-webgl' });
  });

  it('does not accept an already-lost context as usable', () => {
    const lost = context({ lost: true });
    browser([lost, context()]);
    expect(probeStudioWebGL()).toEqual({ webglVersion: 2, performanceCaveat: true });
    expect(lost.loseContext).toHaveBeenCalledOnce();
  });

  it('stays unsupported if both WebGL2 contexts are already lost', () => {
    browser([context({ lost: true }), context({ lost: true }), null, null]);
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: false, webglVersion: 0 });
  });

  it.each([{ extensionThrows: true }, { loseThrows: true }, { removeThrows: true }])('contains cleanup exceptions: %j', (failure) => {
    const env = browser([context(failure)], failure);
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: true, webglVersion: 2 });
    expect(env.canvases[0].remove).toHaveBeenCalledOnce();
    expect(env.canvases[0]).toMatchObject({ width: 0, height: 0 });
  });

  it('handles failure to create a canvas without crashing the application', () => {
    browser([], { createThrows: true });
    expect(detectRetro3DCapabilities()).toMatchObject({ checked: true, supported: false, fallbackReason: 'no-webgl' });
  });

  it('remains unchecked outside a browser', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('navigator', undefined);
    vi.stubGlobal('document', undefined);
    expect(detectRetro3DCapabilities()).toMatchObject({ checked: false, supported: false });
    expect(probeStudioWebGL()).toEqual({ webglVersion: 0 });
  });
});

describe('Studio policy gates and unknown hints', () => {
  it.each([undefined, 0, -1, NaN, Infinity])('does not interpret unknown hint %s as inadequate hardware', (hint) => {
    browser([context()], { memory: hint, cores: hint });
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: true, quality: 'high', deviceMemoryGb: undefined, hardwareConcurrency: undefined });
  });

  it.each([
    { memory: 1, cores: 8, reason: 'low-memory' },
    { memory: 8, cores: 1, reason: 'low-cpu' }
  ])('retains default minimum thresholds: $reason', ({ memory, cores, reason }) => {
    browser([context()], { memory, cores });
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: false, fallbackReason: reason });
  });

  it('permits the exact 2 GB / 2 core boundary and selects medium quality', () => {
    browser([context()], { memory: 2, cores: 2 });
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: true, quality: 'medium' });
  });

  it('honors configured hardware minimums', () => {
    browser([context()], { memory: 4, cores: 8 });
    expect(detectRetro3DCapabilities({ minDeviceMemoryGb: 8 })).toMatchObject({ supported: false, fallbackReason: 'low-memory' });
  });

  it('honors save-data by default even on the compatible WebGL2 path', () => {
    browser([null, context()], { saveData: true });
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: false, saveData: true, performanceCaveat: true, quality: 'low', fallbackReason: 'reduced-data' });
  });

  it('allows explicit save-data consent without overriding hardware limits', () => {
    browser([context()], { saveData: true, memory: 8, cores: 8 });
    expect(detectRetro3DCapabilities({ honorSaveData: false })).toMatchObject({ supported: true, saveData: true });
    browser([context()], { saveData: true, memory: 1, cores: 8 });
    expect(detectRetro3DCapabilities({ honorSaveData: false })).toMatchObject({ supported: false, fallbackReason: 'low-memory' });
  });

  it('keeps reduced motion as a preference, not a WebGL refusal', () => {
    browser([context()], { reducedMotion: true });
    expect(detectRetro3DCapabilities()).toMatchObject({ supported: true, reducedMotion: true });
  });
});

describe('Studio capability hook lifecycle', () => {
  it('does not probe or subscribe when disabled', () => {
    const env = browser([context()]);
    expect(renderHook({}, false)).toMatchObject({ checked: false });
    env.windowTarget.dispatchEvent(new Event('pageshow'));
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(env.createElement).not.toHaveBeenCalled();
  });

  it('does not create extra GPU contexts on visibility/pageshow once supported', () => {
    const env = browser([context()]);
    expect(renderHook()).toMatchObject({ supported: true });
    env.documentTarget.visibilityState = 'hidden';
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    env.documentTarget.visibilityState = 'visible';
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    env.windowTarget.dispatchEvent(new Event('pageshow'));
    expect(env.createElement).toHaveBeenCalledOnce();
  });

  it.each(['pageshow', 'visibilitychange'])('recovers an unsupported PWA on visible %s, then stops reprobes', (event) => {
    const env = browser([null, null, null, null, context()]);
    expect(renderHook()).toMatchObject({ supported: false });
    expect(env.createElement).toHaveBeenCalledTimes(4);
    env.documentTarget.visibilityState = 'hidden';
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    env.windowTarget.dispatchEvent(new Event('pageshow'));
    expect(env.createElement).toHaveBeenCalledTimes(4);
    env.documentTarget.visibilityState = 'visible';
    (event === 'pageshow' ? env.windowTarget : env.documentTarget).dispatchEvent(new Event(event));
    expect(hook.state).toMatchObject({ supported: true });
    env.windowTarget.dispatchEvent(new Event('pageshow'));
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(env.createElement).toHaveBeenCalledTimes(5);
  });

  it('rechecks on explicit retry key changes, not ordinary rerenders', () => {
    const env = browser([null, null, null, null, context()]);
    expect(renderHook({}, true, 0)).toMatchObject({ supported: false });
    renderHook({}, true, 0);
    expect(env.createElement).toHaveBeenCalledTimes(4);
    expect(renderHook({}, true, 1)).toMatchObject({ supported: true });
    expect(env.createElement).toHaveBeenCalledTimes(5);
  });

  it('handles network and motion preference changes and removes all listeners', () => {
    const env = browser([context(), context(), context()], { saveData: true });
    expect(renderHook()).toMatchObject({ fallbackReason: 'reduced-data' });
    env.connection.saveData = false;
    env.connection.dispatchEvent(new Event('change'));
    expect(hook.state).toMatchObject({ supported: true, saveData: false });
    env.motionQuery.matches = true;
    env.motionQuery.dispatchEvent(new Event('change'));
    expect(hook.state).toMatchObject({ supported: true, reducedMotion: true });
    cleanup?.();
    cleanup = undefined;
    const calls = env.createElement.mock.calls.length;
    env.connection.dispatchEvent(new Event('change'));
    env.motionQuery.dispatchEvent(new Event('change'));
    env.windowTarget.dispatchEvent(new Event('pageshow'));
    env.documentTarget.dispatchEvent(new Event('visibilitychange'));
    expect(env.createElement).toHaveBeenCalledTimes(calls);
  });

  it('clears a previous result and subscriptions when disabled after mount', () => {
    const env = browser([context()]);
    renderHook();
    expect(renderHook({}, false)).toMatchObject({ checked: false, supported: false });
    env.connection.dispatchEvent(new Event('change'));
    expect(env.createElement).toHaveBeenCalledOnce();
  });
});
