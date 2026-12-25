export type NotificationPermissionState =
  | 'default'
  | 'denied'
  | 'granted'
  | 'unsupported';

type NotificationLike = {
  new (title: string, options?: NotificationOptions): Notification;
  permission?: NotificationPermission;
  requestPermission?: () => Promise<NotificationPermission>;
};

const getNotificationApi = (): NotificationLike | undefined =>
  typeof Notification === 'undefined' ? undefined : (Notification as NotificationLike);

export const getNotificationPermissionState = (
  notificationApi: Pick<NotificationLike, 'permission'> | undefined = getNotificationApi()
): NotificationPermissionState => {
  if (!notificationApi) return 'unsupported';
  return notificationApi.permission === 'granted' ||
    notificationApi.permission === 'denied' ||
    notificationApi.permission === 'default'
    ? notificationApi.permission
    : 'unsupported';
};

export const requestNotificationPermission = async (): Promise<NotificationPermissionState> => {
  const notificationApi = getNotificationApi();
  const current = getNotificationPermissionState(notificationApi);
  if (current === 'unsupported' || current === 'granted' || current === 'denied') {
    return current;
  }

  try {
    const next = await notificationApi?.requestPermission?.();
    return getNotificationPermissionState({ permission: next });
  } catch {
    return getNotificationPermissionState(notificationApi);
  }
};

export interface SafeNotificationInput {
  body?: string;
  tag?: string;
  title: string;
}

// serviceWorker.ready can wait forever after failed registration. Query the
// current worker once, and discard stalled calls instead of queuing old notices.
const LOOKUP_LIMIT_MS = 5000;
const withTimeout = <T>(operation: Promise<T>, limit: number) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Notification request timed out')), limit);
    operation.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); }
    );
  });

export const showSafeNotification = async ({
  body,
  tag,
  title
}: SafeNotificationInput): Promise<boolean> => {
  if (getNotificationPermissionState() !== 'granted') return false;

  const options: NotificationOptions = {
    body,
    tag,
    silent: false
  };

  const started = Date.now();
  let registration: ServiceWorkerRegistration | undefined;
  try {
    const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
    if (container?.getRegistration) {
      registration = await withTimeout(container.getRegistration(import.meta.env.BASE_URL), LOOKUP_LIMIT_MS);
    }
  } catch {
    // Desktop browsers may still allow a page notification without a worker.
  }

  // The tab may also have slept with the lookup in flight.
  if (Date.now() - started >= LOOKUP_LIMIT_MS || getNotificationPermissionState() !== 'granted') return false;
  try {
    if (registration?.active && registration.showNotification) {
      await withTimeout(registration.showNotification(title, options), 20_000);
      return true;
    }

    const notificationApi = getNotificationApi();
    if (notificationApi) {
      new notificationApi(title, options);
      return true;
    }
  } catch {
    return false;
  }

  return false;
};
