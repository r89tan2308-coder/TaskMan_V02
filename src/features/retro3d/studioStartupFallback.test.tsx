import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LocaleProvider, type AppLocale } from '../../i18n/appLocale';
import { StudioStartupFallback } from './StudioStartupFallback';
import { STUDIO_STARTUP_COPY, studioStartupFallbackState } from './studioStartupState';
import type { Retro3DCapabilityReport, Retro3DFallbackReason } from './types';

const supported: Retro3DCapabilityReport = {
  checked: true, supported: true, webglVersion: 2, quality: 'high',
  reducedMotion: false, saveData: false, deviceMemoryGb: 8, hardwareConcurrency: 8
};
const failure = (reason: Retro3DFallbackReason, overrides: Partial<Retro3DCapabilityReport> = {}) => ({
  ...supported, supported: false, fallbackReason: reason, ...overrides
});
const render = (
  capability: Retro3DCapabilityReport, runtimeReason: Retro3DFallbackReason | null = null,
  locale: AppLocale = 'ru'
) => {
  const callbacks = { onRetryCapability: vi.fn(), onReload: vi.fn(), onAllowData: vi.fn() };
  const html = renderToStaticMarkup(
    <LocaleProvider value={{ locale, setLocale: async () => undefined }}>
      <StudioStartupFallback capability={capability} runtimeReason={runtimeReason}
        posterUrl="/studio3d/studio-poster.webp" {...callbacks} />
    </LocaleProvider>
  );
  return { html, callbacks };
};

describe('Studio startup fallback actions', () => {
  it.each(['no-webgl', 'reduced-data', 'low-memory', 'low-cpu'] as const)(
    'offers a non-reload capability retry for %s', (reason) => {
      const state = studioStartupFallbackState(failure(reason), null);
      expect(state).toMatchObject({ failed: true, reason, canRetryCapability: true, canReload: false });
      const { html } = render(failure(reason));
      expect(html).toContain('Повторить проверку 3D');
      expect(html).not.toContain('Перезагрузить и попробовать 3D');
    }
  );

  it.each(['context-lost', 'model-load-error', 'sustained-low-fps'] as const)(
    'keeps the actual runtime failure %s and requires explicit reload', (reason) => {
      expect(studioStartupFallbackState(supported, reason)).toMatchObject({
        reason, canRetryCapability: false, canReload: true, canAllowData: false
      });
      const { html, callbacks } = render(supported, reason);
      expect(html).toContain(STUDIO_STARTUP_COPY.ru.reasons[reason]);
      expect(html).toContain('Перезагрузить и попробовать 3D');
      expect(html).not.toContain('Повторить проверку 3D');
      for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
    }
  );

  it('preserves a runtime failure when a later capability check also fails', () => {
    expect(studioStartupFallbackState(failure('no-webgl'), 'context-lost')).toMatchObject({
      reason: 'context-lost', canRetryCapability: true, canReload: true
    });
  });

  it('offers download consent only for an active Data Saver gate, never automatically', () => {
    const report = failure('reduced-data', { saveData: true });
    expect(studioStartupFallbackState(report, null).canAllowData).toBe(true);
    const { html, callbacks } = render(report);
    expect(html).toContain('Загрузить 3D (~2 МБ)');
    expect(html).toContain('только для этого сеанса');
    for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
  });

  it.each(['no-webgl', 'low-memory', 'low-cpu'] as const)(
    'does not offer a consent bypass for %s even when Data Saver is reported', (reason) => {
      const report = failure(reason, { saveData: true, performanceCaveat: true });
      expect(studioStartupFallbackState(report, null).canAllowData).toBe(false);
      expect(render(report).html).not.toContain('Загрузить 3D (~2 МБ)');
    }
  );

  it('does not ask for consent again after the capability gate has passed', () => {
    const report = { ...supported, saveData: true };
    expect(studioStartupFallbackState(report, null).canAllowData).toBe(false);
  });

  it.each([supported, { ...supported, checked: false, supported: false, fallbackReason: 'checking-capability' as const }])(
    'does not claim a failure or show a poster while preparing', (capability) => {
      const { html } = render(capability);
      expect(html).toContain(STUDIO_STARTUP_COPY.ru.preparing);
      expect(html).not.toContain('<img');
      expect(html).not.toContain('Повторить проверку 3D');
      expect(studioStartupFallbackState(capability, null).failed).toBe(false);
    }
  );
});

describe('Studio startup diagnostics and localization', () => {
  it.each(['ru', 'en'] as const)('has distinct localized messages for every reason in %s', (locale) => {
    const reasons = Object.values(STUDIO_STARTUP_COPY[locale].reasons);
    expect(new Set(reasons).size).toBe(reasons.length);
    expect(reasons.every((message) => message.length > 10)).toBe(true);
  });

  it('renders the English reason and actions under the English locale', () => {
    const { html } = render(failure('reduced-data', { saveData: true }), null, 'en');
    expect(html).toContain(STUDIO_STARTUP_COPY.en.reasons['reduced-data']);
    expect(html).toContain('Check 3D again');
    expect(html).toContain('Load 3D (~2 MB)');
    expect(html).not.toContain('Повторить');
  });

  it('keeps optional diagnostics collapsed and reports only allowlisted values', () => {
    const report = {
      ...failure('no-webgl', { webglVersion: 1, deviceMemoryGb: undefined, hardwareConcurrency: undefined }),
      userAgent: 'private-user-agent-do-not-render',
      gpuRenderer: 'private-gpu-name-do-not-render'
    };
    const { html } = render(report);
    expect(html).toContain('<details class="tm-studio-startup-diagnostics">');
    expect(html).not.toContain('<details open');
    expect(html).toContain('no-webgl');
    expect(html).toContain('Не сообщено');
    expect(html).not.toContain('private-user-agent');
    expect(html).not.toContain('private-gpu-name');
  });

  it('puts compatibility-mode information only inside the diagnostic details', () => {
    const { html } = render({ ...supported, performanceCaveat: true }, 'context-lost');
    const detailStart = html.indexOf('<details');
    const compatibleStart = html.indexOf(STUDIO_STARTUP_COPY.ru.compatible);
    expect(compatibleStart).toBeGreaterThan(detailStart);
    expect(compatibleStart).toBeLessThan(html.indexOf('</details>'));
    expect(render(supported, 'context-lost').html).not.toContain(STUDIO_STARTUP_COPY.ru.compatible);
  });
});
