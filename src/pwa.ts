let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let observedContainer: ServiceWorkerContainer | null = null;
let controllerChangedSinceLoad = false;
let applyPromise: Promise<PwaApplyResult> | null = null;

export const APP_BUILD_ID = __TASKMAN_BUILD_ID__;
export type PwaUpdateResult = 'pending' | 'no-update' | 'unavailable';
export type PwaApplyResult = 'applied' | 'no-update' | 'cancelled' | 'unavailable';
type OfflineStatus = 'preparing' | 'ready' | 'failed' | 'unsupported';
let offlineStatus: OfflineStatus = 'preparing';
const offlineListeners = new Set<() => void>();
export const getOfflineStatus = () => offlineStatus;
export const subscribeOfflineStatus = (listener: () => void) => {
  offlineListeners.add(listener);
  return () => { offlineListeners.delete(listener); };
};

const setOfflineStatus = (status: OfflineStatus) => {
  if (offlineStatus === status) return;
  offlineStatus = status;
  offlineListeners.forEach(listener => listener());
};

const UPDATE_TIMEOUT_MS = 20_000;
const serviceWorkers = () => {
  try {
    return typeof navigator === 'undefined' ? null : navigator.serviceWorker ?? null;
  } catch {
    // Browser privacy settings can deny access to the serviceWorker property.
    return null;
  }
};

const lookupRegistration = (container: ServiceWorkerContainer) =>
  withTimeout(container.getRegistration(import.meta.env.BASE_URL), 'Registration lookup timed out');

// Activation and control of a particular tab are separate browser events.
const waitForControl = (container: ServiceWorkerContainer) =>
  new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!container.controller) return;
      clearTimeout(timer);
      container.removeEventListener('controllerchange', check);
      resolve();
    };
    const timer = setTimeout(() => {
      container.removeEventListener('controllerchange', check);
      reject(new Error('Service worker control timed out'));
    }, UPDATE_TIMEOUT_MS);
    container.addEventListener('controllerchange', check);
    check();
  });

const registerOffline = async (container: ServiceWorkerContainer) => {
  const workerUrl = `${import.meta.env.BASE_URL}${import.meta.env.DEV ? 'dev-sw.js?dev-sw' : 'sw.js'}`;
  let registration: ServiceWorkerRegistration | undefined;
  try {
    registration = await withTimeout(container.register(workerUrl, {
      scope: import.meta.env.BASE_URL,
      updateViaCache: 'none'
    }), 'Registration timed out');
  } catch {
    // An earlier installation can still be active during an offline launch.
    registration = await lookupRegistration(container);
  }
  const worker = registration?.active ?? registration?.installing ?? registration?.waiting;
  if (!registration || !worker) throw new Error('Offline installation unavailable');
  // The registration promise resolves before Workbox finishes precaching the shell.
  await waitForInstallation(worker, 'activated');
  if (!container.controller) await waitForControl(container);
  return registration;
};

export const initPwa = () => {
  const container = serviceWorkers();
  if (!container) {
    setOfflineStatus('unsupported');
    return Promise.resolve(null);
  }
  if (observedContainer !== container) {
    observedContainer = container;
    let previousController = container.controller;
    container.addEventListener('controllerchange', () => {
      // Another window can activate an update. Record that fact, but never
      // reload this window (and its possible draft) without its own consent.
      if (previousController && container.controller !== previousController) controllerChangedSinceLoad = true;
      previousController = container.controller;
    });
    window.addEventListener('online', () => {
      if (offlineStatus === 'failed') void initPwa();
    });
  }
  if (registrationPromise) return registrationPromise;
  setOfflineStatus('preparing');
  registrationPromise = registerOffline(container)
    .then(registration => {
      setOfflineStatus(container.controller && registration.active === container.controller ? 'ready' : 'failed');
      return registration;
    })
    .catch(() => {
      setOfflineStatus('failed');
      return null;
    })
    .finally(() => { registrationPromise = null; });
  return registrationPromise;
};

const getRegistration = async (container: ServiceWorkerContainer) =>
  registrationPromise ?? await lookupRegistration(container) ?? null;

const withTimeout = <T>(promise: Promise<T>, message: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), UPDATE_TIMEOUT_MS);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });

const waitForInstallation = (worker: ServiceWorker, target: 'installed' | 'activated' = 'installed') =>
  new Promise<void>((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.removeEventListener('statechange', onStateChange);
      if (error) reject(error); else resolve();
    };
    const onStateChange = () => {
      const installed = worker.state === 'installed' || worker.state === 'activating';
      if (worker.state === 'activated' || (target === 'installed' && installed)) finish();
      else if (worker.state === 'redundant') finish(new Error('Update installation failed'));
    };
    const timer = setTimeout(() => finish(new Error('Update installation timed out')), UPDATE_TIMEOUT_MS);
    worker.addEventListener('statechange', onStateChange);
    onStateChange();
  });

const activeUpdate = (registration: ServiceWorkerRegistration, container: ServiceWorkerContainer) =>
  registration.active && (controllerChangedSinceLoad || (container.controller && registration.active !== container.controller))
    ? registration.active : null;

/** Download/check only: safe even while a user is editing another page or tab. */
export const requestPwaUpdate = async (): Promise<PwaUpdateResult> => {
  const container = serviceWorkers();
  if (!container) {
    setOfflineStatus('unsupported');
    return 'unavailable';
  }
  const existing = offlineStatus === 'failed' ? null : await getRegistration(container);
  const registration = existing ?? await initPwa();
  if (!registration) return 'unavailable';
  try {
    // Even an older waiting update should not hide a newer published worker.
    await withTimeout(registration.update(), 'Update check timed out');
    if (registration.installing) await waitForInstallation(registration.installing);
  } catch (error) {
    // A completely downloaded waiting version remains usable while offline.
    if (!registration.waiting && !activeUpdate(registration, container)) throw error;
  }
  if (registration.waiting || activeUpdate(registration, container)) return 'pending';
  if (registration.active?.state !== 'activated' || !container.controller) {
    setOfflineStatus('failed');
    return 'unavailable';
  }
  setOfflineStatus('ready');
  return 'no-update';
};

const activateWorker = (worker: ServiceWorker, container: ServiceWorkerContainer) =>
  new Promise<void>((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.removeEventListener('statechange', checkState);
      container.removeEventListener('controllerchange', checkState);
      if (error) reject(error); else resolve();
    };
    const checkState = () => {
      // Workbox's generated SKIP_WAITING handler has no message ACK. The
      // target worker reaching activated is the acknowledgment we require;
      // neither postMessage returning nor an unrelated controllerchange is it.
      if (worker.state === 'activated') finish();
      else if (worker.state === 'redundant') finish(new Error('Update activation failed'));
    };
    const timer = setTimeout(() => finish(new Error('Update activation timed out')), UPDATE_TIMEOUT_MS);
    worker.addEventListener('statechange', checkState);
    container.addEventListener('controllerchange', checkState);
    checkState();
    if (!finished && worker.state !== 'activating') {
      try { worker.postMessage({ type: 'SKIP_WAITING' }); }
      catch (error) { finish(error instanceof Error ? error : new Error('Update activation message failed')); }
    }
  });

/** Explicit second step only. The caller must confirm drafts are saved first.
 * No other client receives a reload message; no storage/cache is cleared. */
export function applyPwaUpdate(confirmed = false): Promise<PwaApplyResult> {
  if (!confirmed) return Promise.resolve('cancelled');
  if (applyPromise) return applyPromise;
  const apply = async (): Promise<PwaApplyResult> => {
    const container = serviceWorkers();
    if (!container || typeof window === 'undefined') return 'unavailable';
    const registration = await getRegistration(container);
    if (!registration) {
      setOfflineStatus('failed');
      return 'unavailable';
    }
    if (registration.installing) await waitForInstallation(registration.installing);
    const worker = registration.waiting ?? activeUpdate(registration, container);
    if (!worker) return 'no-update';
    await activateWorker(worker, container);
    // The browser can dispatch controllerchange after activation. Only the
    // window whose user confirmed the update should navigate to the new shell.
    window.location.reload();
    return 'applied';
  };
  applyPromise = apply().finally(() => { applyPromise = null; });
  return applyPromise;
}
