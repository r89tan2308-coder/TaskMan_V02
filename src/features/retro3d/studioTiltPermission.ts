export interface StudioTiltPermissionHost {
  isSecureContext: boolean;
  DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
}
export type StudioTiltAccess = 'available' | 'insecure' | 'unsupported';
export type StudioTiltRuntimeStatus = 'idle' | 'calibrating' | 'active' | 'no-sensor';
export type StudioTiltStatus = StudioTiltRuntimeStatus | 'ready' | 'needs-permission' | 'requesting' | 'denied' | 'insecure' | 'unsupported';
export function studioTiltAccess(host: StudioTiltPermissionHost): StudioTiltAccess {
  if (!host.isSecureContext) return 'insecure';
  return host.DeviceOrientationEvent ? 'available' : 'unsupported';
}

/** Restore Chrome-style sensor access without a prompt. A saved preference is
 * not permission: gesture-gated platforms must be explicitly enabled again
 * after a new app session, unless this provider already received a grant. */
export function canRestoreStudioTilt(host: StudioTiltPermissionHost, sessionGranted = false): boolean {
  return studioTiltAccess(host) === 'available' && (sessionGranted || typeof host.DeviceOrientationEvent?.requestPermission !== 'function');
}

/** Call directly from the user's click: Safari requires transient activation. */
export async function requestStudioTiltPermission(host: StudioTiltPermissionHost) {
  const access = studioTiltAccess(host);
  if (access !== 'available') return access;
  try {
    const api = host.DeviceOrientationEvent!;
    if (typeof api.requestPermission !== 'function') return 'granted';
    return await api.requestPermission() === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}
