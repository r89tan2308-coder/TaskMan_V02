import { describe, expect, it, vi } from 'vitest';
import { canRestoreStudioTilt, requestStudioTiltPermission, studioTiltAccess } from './studioTiltPermission';

describe('Studio motion permission', () => {
  it('restores prompt-free access but never substitutes a saved preference for a gesture-gated grant', () => {
    const requestPermission = vi.fn();
    const gated = { isSecureContext: true, DeviceOrientationEvent: { requestPermission } };
    expect(canRestoreStudioTilt(gated)).toBe(false);
    expect(canRestoreStudioTilt(gated, true)).toBe(true);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(canRestoreStudioTilt({ isSecureContext: true, DeviceOrientationEvent: {} })).toBe(true);
    expect(canRestoreStudioTilt({ isSecureContext: false, DeviceOrientationEvent: {} }, true)).toBe(false);
    expect(canRestoreStudioTilt({ isSecureContext: true }, true)).toBe(false);
  });
  it('requires secure context and an orientation API', async () => {
    const requestPermission = vi.fn();
    expect(studioTiltAccess({ isSecureContext: false })).toBe('insecure');
    expect(studioTiltAccess({ isSecureContext: true })).toBe('unsupported');
    expect(await requestStudioTiltPermission({ isSecureContext: false, DeviceOrientationEvent: { requestPermission } })).toBe('insecure');
    expect(requestPermission).not.toHaveBeenCalled();
  });
  it('supports browsers without an explicit permission method', async () => {
    expect(await requestStudioTiltPermission({ isSecureContext: true, DeviceOrientationEvent: {} })).toBe('granted');
  });
  it('requests permission synchronously within the initiating gesture', async () => {
    const requestPermission = vi.fn().mockResolvedValue('granted');
    const pending = requestStudioTiltPermission({ isSecureContext: true, DeviceOrientationEvent: { requestPermission } });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(await pending).toBe('granted');
  });
  it('does not treat denied or rejected permission as enabled', async () => {
    for (const requestPermission of [vi.fn().mockResolvedValue('denied'), vi.fn().mockRejectedValue(new Error('NotAllowedError'))]) {
      expect(await requestStudioTiltPermission({ isSecureContext: true, DeviceOrientationEvent: { requestPermission } })).toBe('denied');
    }
  });
});
