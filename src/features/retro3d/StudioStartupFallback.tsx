import { useState } from 'react';
import { useLocale } from '../../i18n/appLocale';
import type { Retro3DCapabilityReport, Retro3DFallbackReason } from './types';
import { STUDIO_STARTUP_COPY, studioStartupFallbackState } from './studioStartupState';

interface StudioStartupFallbackProps {
  capability: Retro3DCapabilityReport;
  runtimeReason: Retro3DFallbackReason | null;
  posterUrl: string;
  onRetryCapability: () => void;
  onReload: () => void;
  onAllowData: () => void;
}

/** An eager native fallback: no Three imports, GPU probes, or automatic reloads. */
export function StudioStartupFallback({
  capability, runtimeReason, posterUrl, onRetryCapability, onReload, onAllowData
}: StudioStartupFallbackProps) {
  const { locale } = useLocale();
  const copy = STUDIO_STARTUP_COPY[locale];
  const state = studioStartupFallbackState(capability, runtimeReason);
  const [standalone] = useState(() => typeof window !== 'undefined' && (
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  ));
  const reportedNumber = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) ? String(value) : copy.unknown;

  return (
    <section className="tm-studio3d-native-note tm-studio-startup-fallback tm-panel-soft p-3 mb-3">
      {state.failed ? <img src={posterUrl} alt={copy.posterAlt} /> : null}
      <div className="tm-studio-startup-copy">
        <p role="status">
          {state.failed ? (state.reason ? copy.reasons[state.reason] : copy.unavailable) : copy.preparing}
        </p>
        {state.failed ? <p>{copy.actionsAvailable}</p> : null}
      </div>
      <div className="tm-studio-startup-actions">
        {state.canRetryCapability ? <button type="button" className="tm-button tm-button-ghost"
          onClick={onRetryCapability}>{copy.retry}</button> : null}
        {state.canReload ? <button type="button" className="tm-button tm-button-ghost"
          onClick={onReload}>{copy.reload}</button> : null}
        {state.canAllowData ? <div>
          <button type="button" className="tm-button tm-button-ghost"
            onClick={onAllowData}>{copy.allowData}</button>
          <p className="tm-studio-startup-hint">{copy.allowDataHint}</p>
        </div> : null}
      </div>
      <details className="tm-studio-startup-diagnostics">
        <summary>{copy.diagnostics}</summary>
        <dl>
          <div><dt>{copy.reason}</dt><dd>{state.reason ?? (state.failed ? copy.unknown : 'checking-capability')}</dd></div>
          <div><dt>{copy.webgl}</dt><dd>{capability.checked ? capability.webglVersion : copy.unknown}</dd></div>
          <div><dt>{copy.memory}</dt><dd>{reportedNumber(capability.deviceMemoryGb)}</dd></div>
          <div><dt>{copy.cores}</dt><dd>{reportedNumber(capability.hardwareConcurrency)}</dd></div>
          <div><dt>{copy.saveData}</dt><dd>{capability.checked ? (capability.saveData ? copy.yes : copy.no) : copy.unknown}</dd></div>
          <div><dt>{copy.standalone}</dt><dd>{standalone ? copy.yes : copy.no}</dd></div>
        </dl>
        {capability.performanceCaveat ? <p>{copy.compatible}</p> : null}
      </details>
    </section>
  );
}
