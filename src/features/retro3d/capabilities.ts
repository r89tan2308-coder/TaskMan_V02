import { useEffect, useState } from 'react';
import { probeStudioWebGL } from './webglContext';
import type {
  Retro3DCapabilityReport,
  Retro3DPerformancePolicy,
  Retro3DQuality
} from './types';

interface NavigatorWithPerformanceHints extends Navigator {
  deviceMemory?: number;
  connection?: {
    saveData?: boolean;
    addEventListener?: (type: 'change', listener: () => void) => void;
    removeEventListener?: (type: 'change', listener: () => void) => void;
  };
}

const DEFAULT_POLICY: Required<
  Pick<
    Retro3DPerformancePolicy,
    'minDeviceMemoryGb' | 'minHardwareConcurrency' | 'honorSaveData'
  >
> = {
  minDeviceMemoryGb: 2,
  minHardwareConcurrency: 2,
  honorSaveData: true
};

const uncheckedReport: Retro3DCapabilityReport = {
  checked: false,
  supported: false,
  webglVersion: 0,
  quality: 'low',
  reducedMotion: false,
  saveData: false,
  fallbackReason: 'checking-capability'
};

const positiveHint = (value: number | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

function chooseQuality(
  webglVersion: 0 | 1 | 2,
  deviceMemoryGb?: number,
  hardwareConcurrency?: number
): Retro3DQuality {
  if (webglVersion < 2) return 'low';
  if (
    (deviceMemoryGb !== undefined && deviceMemoryGb <= 4) ||
    (hardwareConcurrency !== undefined && hardwareConcurrency <= 4)
  ) {
    return 'medium';
  }
  return 'high';
}

export function detectRetro3DCapabilities(
  policy: Retro3DPerformancePolicy = {}
): Retro3DCapabilityReport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return uncheckedReport;
  }

  const browserNavigator = navigator as NavigatorWithPerformanceHints;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const saveData = Boolean(browserNavigator.connection?.saveData);
  const deviceMemoryGb = positiveHint(browserNavigator.deviceMemory);
  const hardwareConcurrency = positiveHint(browserNavigator.hardwareConcurrency);
  const { webglVersion, performanceCaveat } = probeStudioWebGL();
  const quality = performanceCaveat ? 'low' : chooseQuality(webglVersion, deviceMemoryGb, hardwareConcurrency);
  const minDeviceMemoryGb = policy.minDeviceMemoryGb ?? DEFAULT_POLICY.minDeviceMemoryGb;
  const minHardwareConcurrency =
    policy.minHardwareConcurrency ?? DEFAULT_POLICY.minHardwareConcurrency;
  const honorSaveData = policy.honorSaveData ?? DEFAULT_POLICY.honorSaveData;
  const report: Retro3DCapabilityReport = {
    checked: true,
    supported: true,
    webglVersion,
    quality,
    reducedMotion,
    saveData,
    deviceMemoryGb,
    hardwareConcurrency,
    ...(performanceCaveat ? { performanceCaveat: true } : {})
  };

  // Three r185+ creates a WebGL2 renderer only. A WebGL1 context is useful in
  // diagnostics, but it is not sufficient to mount the R3F runtime.
  if (webglVersion < 2) {
    return { ...report, supported: false, fallbackReason: 'no-webgl' };
  }

  if (honorSaveData && saveData) {
    return { ...report, supported: false, fallbackReason: 'reduced-data' };
  }

  if (deviceMemoryGb !== undefined && deviceMemoryGb < minDeviceMemoryGb) {
    return { ...report, supported: false, fallbackReason: 'low-memory' };
  }

  if (hardwareConcurrency !== undefined && hardwareConcurrency < minHardwareConcurrency) {
    return { ...report, supported: false, fallbackReason: 'low-cpu' };
  }

  return report;
}

export function useRetro3DCapabilities(
  policy: Retro3DPerformancePolicy = {},
  enabled = true,
  retryKey = 0
): Retro3DCapabilityReport {
  const [report, setReport] = useState<Retro3DCapabilityReport>(uncheckedReport);
  const {
    minDeviceMemoryGb,
    minHardwareConcurrency,
    honorSaveData
  } = policy;

  useEffect(() => {
    if (!enabled) {
      setReport(uncheckedReport);
      return;
    }

    const browserNavigator = navigator as NavigatorWithPerformanceHints;
    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let latestReport = uncheckedReport;
    let disposed = false;
    const update = () => {
      if (disposed) return;
      latestReport = detectRetro3DCapabilities({
        minDeviceMemoryGb,
        minHardwareConcurrency,
        honorSaveData
      });
      setReport(latestReport);
    };
    const retryUnsupported = () => {
      // Installed PWAs can resume after transient GPU unavailability. Never
      // create throwaway contexts on top of an already-running scene on resume.
      if (document.visibilityState !== 'hidden' && !latestReport.supported) update();
    };

    update();
    reducedMotionQuery?.addEventListener?.('change', update);
    browserNavigator.connection?.addEventListener?.('change', update);
    document.addEventListener('visibilitychange', retryUnsupported);
    window.addEventListener('pageshow', retryUnsupported);

    return () => {
      disposed = true;
      reducedMotionQuery?.removeEventListener?.('change', update);
      browserNavigator.connection?.removeEventListener?.('change', update);
      document.removeEventListener('visibilitychange', retryUnsupported);
      window.removeEventListener('pageshow', retryUnsupported);
    };
  }, [enabled, honorSaveData, minDeviceMemoryGb, minHardwareConcurrency, retryKey]);

  return report;
}
