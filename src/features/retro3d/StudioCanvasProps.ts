import type { CSSProperties } from 'react';
import type {
  Retro3DAccessibilityMode, Retro3DAction, Retro3DAriaLabels, Retro3DCapabilityReport,
  Retro3DDecoderConfig, Retro3DFallbackRenderer, Retro3DPerformancePolicy,
  Retro3DRuntimeStatus, Retro3DTodayBinding
} from './types';

/** Standalone contract: no dependency on the retired Retro3DCanvas/Scene. */
export interface StudioCanvasProps {
  modelUrl: string;
  binding: Retro3DTodayBinding;
  onAction: (action: Retro3DAction) => void;
  fallbackImageUrl?: string;
  fallbackImageAlt?: string;
  fallback?: Retro3DFallbackRenderer;
  decoderConfig?: Retro3DDecoderConfig;
  performancePolicy?: Retro3DPerformancePolicy;
  capabilityReport?: Retro3DCapabilityReport;
  accessibilityMode?: Retro3DAccessibilityMode;
  ariaLabels?: Partial<Retro3DAriaLabels>;
  forceFallback?: boolean;
  /** Temporarily pause scene input for application overlays; never changes saved view preferences. */
  interactionBlocked?: boolean;
  className?: string;
  style?: CSSProperties;
  onReady?: () => void;
  onStatusChange?: (status: Retro3DRuntimeStatus) => void;
}
