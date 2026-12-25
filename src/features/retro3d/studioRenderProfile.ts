import type { Retro3DCapabilityReport } from './types';

/** A compatible context is usable, but must not silently enable costly effects. */
export function studioRenderProfile(
  capability: Pick<Retro3DCapabilityReport, 'performanceCaveat'>,
  requestedLighting: boolean,
  requestedLiquid: boolean
) {
  const compatible = capability.performanceCaveat === true;
  return {
    compatible,
    realisticLighting: requestedLighting && !compatible,
    completionLiquid: requestedLiquid && !compatible,
    maxDpr: compatible ? 1 : 1.25
  };
}
