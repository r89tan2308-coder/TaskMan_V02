import {
  DEFAULT_STUDIO_VIEW_PREFERENCES, getStudioViewPreferences, setStudioDeviceTiltEnabled,
  setStudioTouchDragEnabled, type StudioViewPreferences
} from './studioViewPreferences';
import {
  canRestoreStudioTilt, requestStudioTiltPermission, studioTiltAccess,
  type StudioTiltAccess, type StudioTiltPermissionHost, type StudioTiltRuntimeStatus, type StudioTiltStatus
} from './studioTiltPermission';

export interface StudioViewSettingsState extends StudioViewPreferences {
  /** Explicit download consent for this App lifetime only; never persisted. */
  studioAllowData: boolean;
  loaded: boolean;
  loadError: boolean;
  savingTouchDrag: boolean;
  savingDeviceTilt: boolean;
  touchDragError: boolean;
  deviceTiltError: boolean;
  tiltAccess: StudioTiltAccess;
  tiltStatus: StudioTiltStatus;
  tiltRuntimeEnabled: boolean;
  tiltRetryToken: number;
  viewResetToken: number;
}
interface StudioViewSettingsServices {
  read: () => Promise<StudioViewPreferences>;
  writeTouch: (enabled: boolean) => Promise<void>;
  writeTilt: (enabled: boolean) => Promise<void>;
}
const DEFAULT_SERVICES: StudioViewSettingsServices = {
  read: getStudioViewPreferences, writeTouch: setStudioTouchDragEnabled, writeTilt: setStudioDeviceTiltEnabled
};

/** App-lifetime preferences and permission grant, independent of route mounts.
 * No sensor listener, render loop or persisted permission token lives here. */
export class StudioViewSettingsStore {
  private listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  private permission: 'granted' | 'needs-permission' | 'requesting' | 'denied';
  private runtimeStatus: StudioTiltRuntimeStatus = 'idle';
  private state: StudioViewSettingsState;

  constructor(private host: StudioTiltPermissionHost, private services = DEFAULT_SERVICES) {
    this.permission = canRestoreStudioTilt(host) ? 'granted' : 'needs-permission';
    this.state = {
      ...DEFAULT_STUDIO_VIEW_PREFERENCES, studioAllowData: false, loaded: false, loadError: false,
      savingTouchDrag: false, savingDeviceTilt: false, touchDragError: false, deviceTiltError: false,
      tiltAccess: studioTiltAccess(host), tiltStatus: 'idle', tiltRuntimeEnabled: false, tiltRetryToken: 0, viewResetToken: 0
    };
    this.publish({});
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<StudioViewSettingsState>) {
    const next = { ...this.state, ...patch };
    next.tiltRuntimeEnabled = next.loaded && next.deviceTiltEnabled && next.tiltAccess === 'available' && this.permission === 'granted';
    next.tiltStatus = next.tiltAccess !== 'available' ? next.tiltAccess
      : this.permission === 'requesting' || this.permission === 'denied' ? this.permission
      : !next.deviceTiltEnabled ? 'idle'
      : this.permission !== 'granted' ? 'needs-permission'
      : this.runtimeStatus === 'idle' ? 'ready' : this.runtimeStatus;
    this.state = next;
    this.listeners.forEach(listener => listener());
  }
  load = (): Promise<void> => {
    if (this.state.loaded) return Promise.resolve();
    if (this.loading) return this.loading;
    this.publish({ loadError: false });
    this.loading = this.services.read().then(preferences => {
      this.publish({ ...preferences, loaded: true, loadError: false });
    }).catch(() => {
      // Do not replace unknown saved choices after a read failure.
      this.publish({ loaded: false, loadError: true });
    }).finally(() => { this.loading = null; });
    return this.loading;
  };
  setTouchDragEnabled = async (enabled: boolean): Promise<void> => {
    if (!this.state.loaded || this.state.savingTouchDrag || enabled === this.state.touchDragEnabled) return;
    this.publish({ savingTouchDrag: true, touchDragError: false });
    try {
      await this.services.writeTouch(enabled);
      this.publish({ touchDragEnabled: enabled });
    } catch { this.publish({ touchDragError: true }); }
    finally { this.publish({ savingTouchDrag: false }); }
  };
  setDeviceTiltEnabled = async (enabled: boolean): Promise<void> => {
    if (!this.state.loaded || this.state.savingDeviceTilt) return;
    if (enabled && this.state.tiltAccess !== 'available') return;
    this.publish({ savingDeviceTilt: true, deviceTiltError: false });
    try {
      if (enabled && this.permission !== 'granted') {
        // Call synchronously from Settings, before any await/storage operation.
        const permission = requestStudioTiltPermission(this.host);
        this.permission = 'requesting';
        this.publish({});
        const result = await permission;
        this.permission = result === 'granted' ? 'granted' : 'denied';
        this.publish({});
        if (result !== 'granted') return;
      }
      if (enabled !== this.state.deviceTiltEnabled) await this.services.writeTilt(enabled);
      this.runtimeStatus = 'idle';
      if (!enabled && this.permission === 'denied') this.permission = canRestoreStudioTilt(this.host) ? 'granted' : 'needs-permission';
      this.publish({ deviceTiltEnabled: enabled, tiltRetryToken: this.state.tiltRetryToken + (enabled ? 1 : 0) });
    } catch { this.publish({ deviceTiltError: true }); }
    finally { this.publish({ savingDeviceTilt: false }); }
  };
  requestTiltAccess = () => this.setDeviceTiltEnabled(true);
  reportTiltStatus = (status: StudioTiltRuntimeStatus) => {
    // Keep the useful failure in Settings after Canvas unmounts; the next scene
    // mount publishes calibrating; a late reading can also clear the warning.
    if (this.runtimeStatus === status || (status === 'idle' && this.runtimeStatus === 'no-sensor')) return;
    this.runtimeStatus = status;
    this.publish({});
  };
  resetView = () => this.publish({ viewResetToken: this.state.viewResetToken + 1 });
  allowStudioData = () => { if (!this.state.studioAllowData) this.publish({ studioAllowData: true }); };
}
