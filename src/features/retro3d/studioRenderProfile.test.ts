import { describe, expect, it } from 'vitest';
import { studioRenderProfile } from './studioRenderProfile';

describe('Studio compatible rendering budget', () => {
  it('caps compatible WebGL at DPR 1 with simple shadows and no liquid', () => {
    expect(studioRenderProfile({ performanceCaveat: true }, true, true)).toEqual({
      compatible: true, realisticLighting: false, completionLiquid: false, maxDpr: 1
    });
  });
  it.each([undefined, false])('preserves saved choices on ordinary WebGL (%s)', (performanceCaveat) => {
    for (const lighting of [true, false]) for (const liquid of [true, false]) {
      expect(studioRenderProfile({ performanceCaveat }, lighting, liquid)).toEqual({
        compatible: false, realisticLighting: lighting, completionLiquid: liquid, maxDpr: 1.25
      });
    }
  });
  it('does not mutate the capability or preferences when computing a temporary budget', () => {
    const capability = Object.freeze({ performanceCaveat: true });
    const requested = Object.freeze({ lighting: true, liquid: true });
    studioRenderProfile(capability, requested.lighting, requested.liquid);
    expect(requested).toEqual({ lighting: true, liquid: true });
    expect(studioRenderProfile({}, requested.lighting, requested.liquid).realisticLighting).toBe(true);
  });
});
