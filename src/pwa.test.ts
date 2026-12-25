import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const makeWorker = (state: ServiceWorkerState = 'installed') =>
  Object.assign(new EventTarget(), { state, postMessage: vi.fn() });
type Worker = ReturnType<typeof makeWorker>;
const changeState = (worker: Worker, state: ServiceWorkerState) => {
  worker.state = state;
  worker.dispatchEvent(new Event('statechange'));
};
const makeRegistration = (options: { waiting?: Worker | null; installing?: Worker | null; active?: Worker | null } = {}) => ({
  waiting: null as Worker | null,
  installing: null as Worker | null,
  active: null as Worker | null,
  update: vi.fn().mockResolvedValue(undefined),
  unregister: vi.fn(),
  ...options
});
const installRegistration = (registration: ReturnType<typeof makeRegistration> | null, controller: Worker | null = registration?.active ?? null) => {
  const serviceWorker = Object.assign(new EventTarget(), {
    controller,
    register: vi.fn().mockResolvedValue(registration),
    getRegistration: vi.fn().mockResolvedValue(registration)
  });
  const reload = vi.fn();
  vi.stubGlobal('navigator', { serviceWorker });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload } }));
  return { serviceWorker, reload };
};
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('safe PWA updates', () => {
  it('reports a waiting update without activating it or reloading any client', async () => {
    const waiting = makeWorker();
    const registration = makeRegistration({ waiting, active: makeWorker('activated') });
    const { serviceWorker, reload } = installRegistration(registration);
    const { initPwa, requestPwaUpdate, APP_BUILD_ID } = await import('./pwa');
    initPwa();
    initPwa();
    expect(await requestPwaUpdate()).toBe('pending');
    expect(serviceWorker.register).toHaveBeenCalledTimes(1);
    expect(serviceWorker.register).toHaveBeenCalledWith(expect.any(String), {
      scope: '/', updateViaCache: 'none'
    });
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(registration.update).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(new Date(APP_BUILD_ID).toISOString()).toBe(APP_BUILD_ID);
  });

  it('checks for the latest worker even when an older update is already waiting', async () => {
    vi.useFakeTimers();
    const older = makeWorker();
    const newest = makeWorker('installing');
    const registration = makeRegistration({ waiting: older });
    registration.update.mockImplementation(async () => { registration.installing = newest; });
    installRegistration(registration);
    const { requestPwaUpdate } = await import('./pwa');
    const result = requestPwaUpdate();
    await settle();
    registration.waiting = newest;
    registration.installing = null;
    changeState(newest, 'installed');
    expect(await result).toBe('pending');
    expect(registration.update).toHaveBeenCalledOnce();
    expect(newest.postMessage).not.toHaveBeenCalled();
    expect(older.postMessage).not.toHaveBeenCalled();
  });

  it('waits until downloading completes and removes its listener', async () => {
    vi.useFakeTimers();
    const worker = makeWorker('installing');
    const remove = vi.spyOn(worker, 'removeEventListener');
    const registration = makeRegistration({ installing: worker });
    installRegistration(registration);
    const { requestPwaUpdate } = await import('./pwa');
    const result = requestPwaUpdate();
    await settle();
    registration.waiting = worker;
    changeState(worker, 'installed');
    expect(await result).toBe('pending');
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('statechange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports installation failure without reloading', async () => {
    vi.useFakeTimers();
    const worker = makeWorker('installing');
    const { reload } = installRegistration(makeRegistration({ installing: worker }));
    const { requestPwaUpdate } = await import('./pwa');
    const result = requestPwaUpdate();
    const rejected = expect(result).rejects.toThrow('installation failed');
    await settle();
    changeState(worker, 'redundant');
    await rejected;
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports a failed network check but keeps a fully downloaded update usable offline', async () => {
    const registration = makeRegistration();
    registration.update.mockRejectedValue(new Error('offline'));
    installRegistration(registration);
    const { requestPwaUpdate } = await import('./pwa');
    await expect(requestPwaUpdate()).rejects.toThrow('offline');
    registration.waiting = makeWorker();
    expect(await requestPwaUpdate()).toBe('pending');
    expect(registration.waiting.postMessage).not.toHaveBeenCalled();
  });

  it('times out a stalled check without unregistering or clearing saved data', async () => {
    vi.useFakeTimers();
    const registration = makeRegistration();
    registration.update.mockImplementation(() => new Promise(() => {}));
    const { reload } = installRegistration(registration);
    const clearCaches = vi.fn();
    const deleteDatabase = vi.fn();
    vi.stubGlobal('caches', { delete: clearCaches });
    vi.stubGlobal('indexedDB', { deleteDatabase });
    const { requestPwaUpdate } = await import('./pwa');
    const result = expect(requestPwaUpdate()).rejects.toThrow('check timed out');
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(clearCaches).not.toHaveBeenCalled();
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries a failed first registration from the update button and waits for activation', async () => {
    vi.useFakeTimers();
    const { serviceWorker, reload } = installRegistration(null);
    serviceWorker.register.mockRejectedValueOnce(new Error('offline'));
    const { initPwa, requestPwaUpdate, getOfflineStatus, subscribeOfflineStatus } = await import('./pwa');
    const states: string[] = [];
    const unsubscribe = subscribeOfflineStatus(() => states.push(getOfflineStatus()));
    await initPwa();
    expect(getOfflineStatus()).toBe('failed');
    const worker = makeWorker('installing');
    const registration = makeRegistration({ installing: worker });
    serviceWorker.register.mockResolvedValueOnce(registration);
    const retry = requestPwaUpdate();
    await settle();
    changeState(worker, 'installed');
    await settle();
    expect(getOfflineStatus()).toBe('preparing');
    registration.active = worker;
    registration.installing = null;
    changeState(worker, 'activated');
    await settle();
    expect(getOfflineStatus()).toBe('preparing');
    serviceWorker.controller = worker;
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(await retry).toBe('no-update');
    expect(states).toEqual(['failed', 'preparing', 'ready']);
    unsubscribe();
    expect(serviceWorker.register).toHaveBeenCalledTimes(2);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('automatically retries after a failed precache when connectivity returns', async () => {
    vi.useFakeTimers();
    const worker = makeWorker('installing');
    const { serviceWorker, reload } = installRegistration(makeRegistration({ installing: worker }));
    const { initPwa, getOfflineStatus } = await import('./pwa');
    const started = initPwa();
    await settle();
    changeState(worker, 'redundant');
    await started;
    expect(getOfflineStatus()).toBe('failed');
    serviceWorker.controller = makeWorker('activated');
    serviceWorker.register.mockResolvedValue(makeRegistration({ active: serviceWorker.controller }));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(getOfflineStatus()).toBe('ready');
    window.dispatchEvent(new Event('online'));
    expect(serviceWorker.register).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recognizes an already active offline installation if registration fails', async () => {
    const { serviceWorker } = installRegistration(makeRegistration({ active: makeWorker('activated') }));
    serviceWorker.register.mockRejectedValue(new Error('offline'));
    const { initPwa, getOfflineStatus } = await import('./pwa');
    await initPwa();
    expect(getOfflineStatus()).toBe('ready');
  });

  it('allows another attempt after a stalled installation without reloading', async () => {
    vi.useFakeTimers();
    const worker = makeWorker('installing');
    const { serviceWorker, reload } = installRegistration(makeRegistration({ installing: worker }));
    const { initPwa, getOfflineStatus, requestPwaUpdate } = await import('./pwa');
    const attempt = initPwa();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await attempt).toBeNull();
    expect(getOfflineStatus()).toBe('failed');
    serviceWorker.controller = makeWorker('activated');
    serviceWorker.register.mockResolvedValue(makeRegistration({ active: serviceWorker.controller }));
    expect(await requestPwaUpdate()).toBe('no-update');
    expect(getOfflineStatus()).toBe('ready');
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors a manual retry even when the initial registration is still failing', async () => {
    const { serviceWorker } = installRegistration(null);
    const active = makeWorker('activated');
    serviceWorker.register.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async () => {
        serviceWorker.controller = active;
        return makeRegistration({ active });
      });
    const { initPwa, requestPwaUpdate, getOfflineStatus } = await import('./pwa');
    void initPwa();
    expect(await requestPwaUpdate()).toBe('no-update');
    expect(getOfflineStatus()).toBe('ready');
    expect(serviceWorker.register).toHaveBeenCalledTimes(2);
  });

  it('does nothing without explicit confirmation', async () => {
    const waiting = makeWorker();
    const { serviceWorker, reload } = installRegistration(makeRegistration({ waiting }));
    const { applyPwaUpdate } = await import('./pwa');
    expect(await applyPwaUpdate()).toBe('cancelled');
    expect(await applyPwaUpdate(false)).toBe('cancelled');
    expect(serviceWorker.getRegistration).not.toHaveBeenCalled();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('activates only on consent and reloads only after the target worker acknowledges activation', async () => {
    vi.useFakeTimers();
    const waiting = makeWorker();
    const oldController = makeWorker('activated');
    const registration = makeRegistration({ waiting, active: oldController });
    const { serviceWorker, reload } = installRegistration(registration, oldController);
    const removeWorker = vi.spyOn(waiting, 'removeEventListener');
    const removeContainer = vi.spyOn(serviceWorker, 'removeEventListener');
    const { applyPwaUpdate } = await import('./pwa');
    const result = applyPwaUpdate(true);
    expect(applyPwaUpdate(true)).toBe(result);
    await settle();
    expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();
    changeState(waiting, 'activating');
    await settle();
    expect(reload).not.toHaveBeenCalled();
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    await settle();
    expect(reload).not.toHaveBeenCalled();
    registration.active = waiting;
    registration.waiting = null;
    changeState(waiting, 'activated');
    expect(await result).toBe('applied');
    expect(reload).toHaveBeenCalledTimes(1);
    // Activation can precede the browser's controllerchange notification.
    expect(serviceWorker.controller).toBe(oldController);
    expect(removeWorker).toHaveBeenCalledWith('statechange', expect.any(Function));
    expect(removeContainer).toHaveBeenCalledWith('controllerchange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for a target already activating without sending SKIP_WAITING again', async () => {
    vi.useFakeTimers();
    const oldController = makeWorker('activated');
    const active = makeWorker('activating');
    const { reload } = installRegistration(makeRegistration({ active }), oldController);
    const { applyPwaUpdate } = await import('./pwa');
    const result = applyPwaUpdate(true);
    await settle();
    expect(active.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    changeState(active, 'activated');
    expect(await result).toBe('applied');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('detects an already active update even while this window still has its old controller', async () => {
    const oldController = makeWorker('activated');
    const active = makeWorker('activated');
    const { reload } = installRegistration(makeRegistration({ active }), oldController);
    const { requestPwaUpdate, applyPwaUpdate } = await import('./pwa');
    expect(await requestPwaUpdate()).toBe('pending');
    expect(reload).not.toHaveBeenCalled();
    expect(await applyPwaUpdate(true)).toBe('applied');
    expect(active.postMessage).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('never automatically reloads when another window changes this window controller', async () => {
    const oldController = makeWorker('activated');
    const next = makeWorker('activated');
    const registration = makeRegistration({ active: oldController });
    const { serviceWorker, reload } = installRegistration(registration, oldController);
    const { initPwa, requestPwaUpdate, applyPwaUpdate } = await import('./pwa');
    initPwa();
    registration.active = next;
    serviceWorker.controller = next;
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
    expect(await requestPwaUpdate()).toBe('pending');
    expect(reload).not.toHaveBeenCalled();
    expect(await applyPwaUpdate(true)).toBe('applied');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not mistake first installation taking control for a new app version', async () => {
    const registration = makeRegistration();
    const { serviceWorker, reload } = installRegistration(registration);
    const { initPwa, requestPwaUpdate } = await import('./pwa');
    initPwa();
    registration.active = makeWorker('activated');
    serviceWorker.controller = registration.active;
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(await requestPwaUpdate()).toBe('no-update');
    registration.active = makeWorker('activated');
    serviceWorker.controller = registration.active;
    serviceWorker.dispatchEvent(new Event('controllerchange'));
    expect(await requestPwaUpdate()).toBe('pending');
    expect(reload).not.toHaveBeenCalled();
  });

  it('never promises offline access if the activated worker fails to control the tab', async () => {
    vi.useFakeTimers();
    const registration = makeRegistration({ active: makeWorker('activated') });
    const { reload } = installRegistration(registration, null);
    const { initPwa, getOfflineStatus } = await import('./pwa');
    const start = initPwa();
    await settle();
    expect(getOfflineStatus()).toBe('preparing');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await start).toBeNull();
    expect(getOfflineStatus()).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it('cleans up a timed-out activation and allows an explicit retry', async () => {
    vi.useFakeTimers();
    const waiting = makeWorker();
    const { serviceWorker, reload } = installRegistration(makeRegistration({ waiting }));
    const remove = vi.spyOn(waiting, 'removeEventListener');
    const removeContainer = vi.spyOn(serviceWorker, 'removeEventListener');
    const { applyPwaUpdate } = await import('./pwa');
    const result = expect(applyPwaUpdate(true)).rejects.toThrow('activation timed out');
    await vi.advanceTimersByTimeAsync(20_000);
    await result;
    expect(reload).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('statechange', expect.any(Function));
    expect(removeContainer).toHaveBeenCalledWith('controllerchange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
    const retry = applyPwaUpdate(true);
    await settle();
    changeState(waiting, 'activated');
    expect(await retry).toBe('applied');
    expect(waiting.postMessage).toHaveBeenCalledTimes(2);
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each(['redundant', 'message-error'] as const)('does not reload after %s', async failure => {
    vi.useFakeTimers();
    const waiting = makeWorker();
    if (failure === 'message-error') waiting.postMessage.mockImplementation(() => { throw new Error('send failed'); });
    const { reload } = installRegistration(makeRegistration({ waiting }));
    const { applyPwaUpdate } = await import('./pwa');
    const result = expect(applyPwaUpdate(true)).rejects.toThrow(failure === 'redundant' ? 'activation failed' : 'send failed');
    await settle();
    if (failure === 'redundant') changeState(waiting, 'redundant');
    await result;
    expect(reload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('distinguishes failed registration from an up-to-date application', async () => {
    const { serviceWorker, reload } = installRegistration(null);
    const { requestPwaUpdate, applyPwaUpdate, getOfflineStatus } = await import('./pwa');
    expect(await requestPwaUpdate()).toBe('unavailable');
    expect(getOfflineStatus()).toBe('failed');
    expect(await applyPwaUpdate(true)).toBe('unavailable');
    serviceWorker.getRegistration.mockResolvedValue(makeRegistration());
    expect(await applyPwaUpdate(true)).toBe('no-update');
    expect(reload).not.toHaveBeenCalled();
  });

  it('supports browsers without service workers', async () => {
    vi.stubGlobal('navigator', {});
    const { initPwa, requestPwaUpdate, applyPwaUpdate, getOfflineStatus } = await import('./pwa');
    expect(() => initPwa()).not.toThrow();
    expect(getOfflineStatus()).toBe('unsupported');
    expect(await requestPwaUpdate()).toBe('unavailable');
    expect(await applyPwaUpdate(true)).toBe('unavailable');
  });
});
