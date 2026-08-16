import { describe, expect, it } from 'vitest';
import { isAppOrientationMismatch, isAppOrientationMode } from './orientationPreferences';

describe('orientation preferences', () => {
  it('accepts only supported orientation modes', () => {
    expect(isAppOrientationMode('auto')).toBe(true);
    expect(isAppOrientationMode('portrait')).toBe(true);
    expect(isAppOrientationMode('landscape')).toBe(true);
    expect(isAppOrientationMode('portrait-primary')).toBe(false);
    expect(isAppOrientationMode(undefined)).toBe(false);
  });

  it('detects when the viewport does not match the selected mode', () => {
    expect(isAppOrientationMismatch('auto', 844, 390)).toBe(false);
    expect(isAppOrientationMismatch('portrait', 390, 844)).toBe(false);
    expect(isAppOrientationMismatch('portrait', 844, 390)).toBe(true);
    expect(isAppOrientationMismatch('landscape', 844, 390)).toBe(false);
    expect(isAppOrientationMismatch('landscape', 390, 844)).toBe(true);
    expect(isAppOrientationMismatch('portrait', 500, 500)).toBe(false);
  });
});
