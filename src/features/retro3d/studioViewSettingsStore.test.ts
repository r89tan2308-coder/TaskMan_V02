import { describe, expect, it, vi } from 'vitest';
import { StudioViewSettingsStore } from './studioViewSettingsStore';
import type { StudioViewPreferences } from './studioViewPreferences';
import type { StudioTiltPermissionHost } from './studioTiltPermission';

const chrome: StudioTiltPermissionHost = { isSecureContext: true, DeviceOrientationEvent: {} };
const preferences = (touchDragEnabled = false, deviceTiltEnabled = false) => ({ touchDragEnabled, deviceTiltEnabled });
function services(saved = preferences()) {
  return { read: vi.fn<() => Promise<StudioViewPreferences>>().mockResolvedValue(saved),
    writeTouch: vi.fn<(enabled: boolean) => Promise<void>>().mockResolvedValue(),
    writeTilt: vi.fn<(enabled: boolean) => Promise<void>>().mockResolvedValue() };
}
function gatedHost() {
  const requestPermission = vi.fn<() => Promise<string>>().mockResolvedValue('granted');
  return { host: { isSecureContext: true, DeviceOrientationEvent: { requestPermission } }, requestPermission };
}

describe('App-lifetime Studio view settings', () => {
  it('retains explicit data-saver consent across routes, but never across new app sessions or in DB', async () => {
    const db = services(preferences(true, true));
    const store = new StudioViewSettingsStore(chrome, db);
    await store.load();
    expect(store.getSnapshot().studioAllowData).toBe(false);
    store.allowStudioData();
    store.reportTiltStatus('idle');
    await store.load();
    expect(store.getSnapshot().studioAllowData).toBe(true);
    expect(db.writeTouch).not.toHaveBeenCalled();
    expect(db.writeTilt).not.toHaveBeenCalled();
    const nextLaunch = new StudioViewSettingsStore(chrome, db);
    await nextLaunch.load();
    expect(nextLaunch.getSnapshot().studioAllowData).toBe(false);
  });
  it('starts with opt-in modes off, and deduplicates StrictMode preference loading', async () => {
    const db = services();
    const store = new StudioViewSettingsStore(chrome, db);
    expect(store.getSnapshot()).toMatchObject({ loaded: false, touchDragEnabled: false, deviceTiltEnabled: false, tiltRuntimeEnabled: false });
    const first = store.load();
    expect(store.load()).toBe(first);
    await first;
    expect(db.read).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ loaded: true, touchDragEnabled: false, tiltStatus: 'idle' });
  });

  it('restores both modes on a new Chrome app session without requesting permission', async () => {
    const store = new StudioViewSettingsStore(chrome, services(preferences(true, true)));
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ touchDragEnabled: true, deviceTiltEnabled: true, tiltRuntimeEnabled: true, tiltStatus: 'ready' });
    store.reportTiltStatus('active');
    store.reportTiltStatus('idle'); // Today unmounted while navigating to Settings.
    expect(store.getSnapshot()).toMatchObject({ touchDragEnabled: true, deviceTiltEnabled: true, tiltRuntimeEnabled: true, tiltStatus: 'ready' });
  });

  it('restores a saved preference on a gesture-gated platform without silently prompting', async () => {
    const { host, requestPermission } = gatedHost();
    const store = new StudioViewSettingsStore(host, services(preferences(false, true)));
    await store.load();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, tiltRuntimeEnabled: false, tiltStatus: 'needs-permission' });
    await store.requestTiltAccess();
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, tiltRuntimeEnabled: true, tiltStatus: 'ready' });
    store.reportTiltStatus('idle');
    await store.requestTiltAccess();
    expect(requestPermission).toHaveBeenCalledOnce(); // same provider/session grant
    const nextLaunch = new StudioViewSettingsStore(host, services(preferences(false, true)));
    await nextLaunch.load();
    expect(nextLaunch.getSnapshot().tiltStatus).toBe('needs-permission');
    expect(requestPermission).toHaveBeenCalledOnce(); // grant never persisted
  });

  it('requests permission in the Settings gesture before waiting for storage', async () => {
    const { host, requestPermission } = gatedHost();
    let finish!: (result: string) => void;
    requestPermission.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const db = services();
    const store = new StudioViewSettingsStore(host, db);
    await store.load();
    const pending = store.setDeviceTiltEnabled(true);
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(db.writeTilt).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: false, tiltStatus: 'requesting', savingDeviceTilt: true });
    void store.requestTiltAccess();
    expect(requestPermission).toHaveBeenCalledOnce();
    finish('granted');
    await pending;
    expect(db.writeTilt).toHaveBeenCalledExactlyOnceWith(true);
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, tiltRuntimeEnabled: true, savingDeviceTilt: false });
  });

  it.each(['denied', 'rejected'])('does not enable or save tilt after permission is %s', async outcome => {
    const { host, requestPermission } = gatedHost();
    if (outcome === 'denied') requestPermission.mockResolvedValue('denied');
    else requestPermission.mockRejectedValue(new Error('NotAllowedError'));
    const db = services();
    const store = new StudioViewSettingsStore(host, db);
    await store.load();
    await store.setDeviceTiltEnabled(true);
    expect(db.writeTilt).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: false, tiltRuntimeEnabled: false, tiltStatus: 'denied', savingDeviceTilt: false });
  });

  it('commits checkboxes only after their persistence succeeds and retains old values on errors', async () => {
    const db = services();
    let finish!: () => void;
    db.writeTouch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const store = new StudioViewSettingsStore(chrome, db);
    await store.load();
    const pending = store.setTouchDragEnabled(true);
    expect(store.getSnapshot()).toMatchObject({ touchDragEnabled: false, savingTouchDrag: true });
    finish();
    await pending;
    expect(store.getSnapshot()).toMatchObject({ touchDragEnabled: true, savingTouchDrag: false });
    db.writeTouch.mockRejectedValueOnce(new Error('Quota exceeded'));
    await store.setTouchDragEnabled(false);
    expect(store.getSnapshot()).toMatchObject({ touchDragEnabled: true, touchDragError: true, savingTouchDrag: false });
    db.writeTilt.mockRejectedValueOnce(new Error('Quota exceeded'));
    await store.setDeviceTiltEnabled(true);
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: false, tiltRuntimeEnabled: false, deviceTiltError: true, savingDeviceTilt: false });
  });

  it('keeps a session grant after a failed write, so a retry does not prompt twice', async () => {
    const { host, requestPermission } = gatedHost();
    const db = services();
    db.writeTilt.mockRejectedValueOnce(new Error('Quota exceeded'));
    const store = new StudioViewSettingsStore(host, db);
    await store.load();
    await store.setDeviceTiltEnabled(true);
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: false, deviceTiltError: true });
    await store.setDeviceTiltEnabled(true);
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, tiltRuntimeEnabled: true, deviceTiltError: false });
  });

  it('disables a saved tilt choice even when sensors are unavailable or permission was denied', async () => {
    for (const host of [{ isSecureContext: false }, { isSecureContext: true }]) {
      const db = services(preferences(true, true));
      const store = new StudioViewSettingsStore(host, db);
      await store.load();
      expect(store.getSnapshot().tiltRuntimeEnabled).toBe(false);
      await store.setDeviceTiltEnabled(false);
      expect(db.writeTilt).toHaveBeenCalledExactlyOnceWith(false);
      expect(store.getSnapshot().deviceTiltEnabled).toBe(false);
    }
  });

  it('keeps saved modes intact when a sensor attempt times out and clears the warning on a new scene attempt', async () => {
    const store = new StudioViewSettingsStore(chrome, services(preferences(true, true)));
    await store.load();
    store.reportTiltStatus('no-sensor');
    store.reportTiltStatus('idle');
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, touchDragEnabled: true, tiltStatus: 'no-sensor' });
    store.reportTiltStatus('calibrating');
    expect(store.getSnapshot().tiltStatus).toBe('calibrating');
  });

  it('surfaces load errors, blocks unknown-value overwrites and supports an explicit read retry', async () => {
    const db = services(preferences(true, true));
    db.read.mockRejectedValueOnce(new Error('Database unavailable'));
    const store = new StudioViewSettingsStore(chrome, db);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loaded: false, loadError: true });
    await store.setTouchDragEnabled(true);
    await store.setDeviceTiltEnabled(true);
    expect(db.writeTouch).not.toHaveBeenCalled();
    expect(db.writeTilt).not.toHaveBeenCalled();
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ loaded: true, loadError: false, touchDragEnabled: true, deviceTiltEnabled: true });
  });

  it('restarts an already enabled sensor on explicit retry without saving or requesting permission again', async () => {
    const { host, requestPermission } = gatedHost();
    const db = services();
    const store = new StudioViewSettingsStore(host, db);
    await store.load();
    await store.setDeviceTiltEnabled(true);
    const firstToken = store.getSnapshot().tiltRetryToken;
    store.reportTiltStatus('no-sensor');
    await store.requestTiltAccess();
    expect(store.getSnapshot()).toMatchObject({ deviceTiltEnabled: true, tiltRuntimeEnabled: true,
      tiltStatus: 'ready', tiltRetryToken: firstToken + 1 });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(db.writeTilt).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('reset is a finite app-level command, not a change to either saved mode', async () => {
    const db = services(preferences(true, true));
    const store = new StudioViewSettingsStore(chrome, db);
    await store.load();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.resetView();
    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toMatchObject({ viewResetToken: 1, touchDragEnabled: true, deviceTiltEnabled: true });
    expect(db.writeTouch).not.toHaveBeenCalled();
    expect(db.writeTilt).not.toHaveBeenCalled();
    stop();
    store.resetView();
    expect(listener).toHaveBeenCalledOnce();
  });
});
