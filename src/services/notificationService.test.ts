import { afterEach, describe, expect, it, vi } from 'vitest';
import { getNotificationPermissionState, showSafeNotification } from './notificationService';

describe('notification permission state', () => {
  it('reports unsupported when Notification API is missing', () => {
    expect(getNotificationPermissionState(undefined)).toBe('unsupported');
  });

  it('reports granted permission', () => {
    expect(getNotificationPermissionState({ permission: 'granted' })).toBe('granted');
  });

  it('reports denied permission without converting it to a promptable state', () => {
    expect(getNotificationPermissionState({ permission: 'denied' })).toBe('denied');
  });

  it('reports default permission before explicit user action', () => {
    expect(getNotificationPermissionState({ permission: 'default' })).toBe('default');
  });
});

describe('notification delivery', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const message = { tag: 'test', title: 'Reminder' };
  const setup = (getRegistration: () => Promise<unknown>) => {
    const fallback = vi.fn();
    vi.stubGlobal('Notification', class {
      static permission = 'granted';
      constructor() { fallback(); }
    });
    vi.stubGlobal('navigator', {
      serviceWorker: { getRegistration, ready: new Promise(() => {}) }
    });
    return fallback;
  };

  it('can deliver on a desktop after a failed service worker installation', async () => {
    const fallback = setup(async () => undefined);
    expect(await showSafeNotification(message)).toBe(true);
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('does not send an expired notice after a stalled lookup recovers', async () => {
    vi.useFakeTimers();
    const showNotification = vi.fn();
    let finish!: (value: unknown) => void;
    const fallback = setup(() => new Promise(resolve => { finish = resolve; }));
    const sent = showSafeNotification(message);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await sent).toBe(false);
    finish({ active: {}, showNotification });
    await vi.advanceTimersByTimeAsync(0);
    expect(fallback).not.toHaveBeenCalled();
    expect(showNotification).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases a stalled delivery without issuing a second notification', async () => {
    vi.useFakeTimers();
    const showNotification = vi.fn(() => new Promise(() => {}));
    const fallback = setup(async () => ({ active: {}, showNotification }));
    const sent = showSafeNotification(message);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await sent).toBe(false);
    expect(showNotification).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
