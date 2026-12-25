/** Shared by the compatible capability probe and the actual Three renderer.
 * No high-performance GPU request or renderer/vendor fingerprint is needed. */
export const STUDIO_WEBGL_CONTEXT_ATTRIBUTES: Readonly<WebGLContextAttributes> = Object.freeze({
  alpha: true,
  antialias: true,
  depth: true,
  powerPreference: 'low-power',
  failIfMajorPerformanceCaveat: false
});

export interface StudioWebGLProbe {
  webglVersion: 0 | 1 | 2;
  /** Strict creation failed, but the ordinary runtime-compatible context works. */
  performanceCaveat?: boolean;
}

/** Each attempt owns a fresh tiny canvas: getContext cannot replace an existing
 * context or renegotiate its attributes on a previously used canvas. */
function probeContext(type: 'webgl2' | 'webgl' | 'experimental-webgl', strict: boolean): boolean {
  let canvas: HTMLCanvasElement | undefined;
  let context: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    context = canvas.getContext(type, {
      ...STUDIO_WEBGL_CONTEXT_ATTRIBUTES,
      failIfMajorPerformanceCaveat: strict
    }) as WebGLRenderingContext | WebGL2RenderingContext | null;
    return Boolean(context && !context.isContextLost());
  } catch {
    return false;
  } finally {
    // A failed/lost context may throw even during cleanup; do not turn an
    // optional GPU probe into an application failure or retain its canvas.
    try { context?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* Already unavailable. */ }
    try { if (canvas) { canvas.width = 0; canvas.height = 0; } } catch { /* Detached/lost canvas. */ }
    try { canvas?.remove(); } catch { /* The probe was never attached to the DOM. */ }
  }
}

export function probeStudioWebGL(): StudioWebGLProbe {
  if (typeof document === 'undefined') return { webglVersion: 0 };
  if (probeContext('webgl2', true)) return { webglVersion: 2 };
  if (probeContext('webgl2', false)) return { webglVersion: 2, performanceCaveat: true };
  // Diagnostic only. Three r185 requires WebGL2, so this never enables runtime.
  const webgl1 = probeContext('webgl', false) || probeContext('experimental-webgl', false);
  return { webglVersion: webgl1 ? 1 : 0 };
}
