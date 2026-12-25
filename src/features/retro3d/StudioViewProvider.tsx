import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { StudioViewSettingsStore, type StudioViewSettingsState } from './studioViewSettingsStore';
import type { StudioTiltPermissionHost, StudioTiltRuntimeStatus } from './studioTiltPermission';

interface StudioViewContextValue extends StudioViewSettingsState {
  allowStudioData: () => void;
  setTouchDragEnabled: (enabled: boolean) => Promise<void>;
  setDeviceTiltEnabled: (enabled: boolean) => Promise<void>;
  requestTiltAccess: () => Promise<void>;
  reportTiltStatus: (status: StudioTiltRuntimeStatus) => void;
  retryLoad: () => Promise<void>;
  resetView: () => void;
}
const noAction = async () => undefined;
// Standalone scene fixtures remain usable and frontal without a provider.
const StudioViewContext = createContext<StudioViewContextValue>({
  touchDragEnabled: false, deviceTiltEnabled: false, studioAllowData: false, loaded: false, loadError: false,
  savingTouchDrag: false, savingDeviceTilt: false, touchDragError: false, deviceTiltError: false,
  tiltAccess: 'unsupported', tiltStatus: 'idle', tiltRuntimeEnabled: false, tiltRetryToken: 0, viewResetToken: 0,
  setTouchDragEnabled: noAction, setDeviceTiltEnabled: noAction, requestTiltAccess: noAction,
  reportTiltStatus: () => undefined, retryLoad: noAction, resetView: () => undefined, allowStudioData: () => undefined
});

export function StudioViewProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new StudioViewSettingsStore(typeof window === 'undefined'
    ? { isSecureContext: false } : window as unknown as StudioTiltPermissionHost));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => { void store.load(); }, [store]);
  const value = useMemo(() => ({
    ...state, setTouchDragEnabled: store.setTouchDragEnabled,
    setDeviceTiltEnabled: store.setDeviceTiltEnabled, requestTiltAccess: store.requestTiltAccess,
    reportTiltStatus: store.reportTiltStatus, retryLoad: store.load, resetView: store.resetView,
    allowStudioData: store.allowStudioData
  }), [state, store]);
  return <StudioViewContext.Provider value={value}>{children}</StudioViewContext.Provider>;
}

export const useStudioView = () => useContext(StudioViewContext);
