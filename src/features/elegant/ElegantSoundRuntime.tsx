import { useEffect } from 'react';
import {
  onElegantSound,
  type ElegantSoundEventType
} from './elegantSoundEvents';

interface ToneSpec {
  type: OscillatorType;
  startHz: number;
  endHz: number;
  delaySeconds: number;
  durationSeconds: number;
  peakGain: number;
}

const CUE_TONES: Record<ElegantSoundEventType, readonly ToneSpec[]> = {
  complete: [
    {
      type: 'triangle',
      startHz: 493.88,
      endHz: 523.25,
      delaySeconds: 0,
      durationSeconds: 0.15,
      peakGain: 0.014
    },
    {
      type: 'sine',
      startHz: 659.25,
      endHz: 659.25,
      delaySeconds: 0.055,
      durationSeconds: 0.2,
      peakGain: 0.018
    }
  ],
  confirm: [
    {
      type: 'sine',
      startHz: 392,
      endHz: 440,
      delaySeconds: 0,
      durationSeconds: 0.085,
      peakGain: 0.012
    }
  ],
  undo: [
    {
      type: 'sine',
      startHz: 523.25,
      endHz: 392,
      delaySeconds: 0,
      durationSeconds: 0.125,
      peakGain: 0.011
    }
  ],
  remove: [
    {
      type: 'sine',
      startHz: 164.81,
      endHz: 110,
      delaySeconds: 0,
      durationSeconds: 0.09,
      peakGain: 0.008
    }
  ],
  preview: [
    {
      type: 'triangle',
      startHz: 440,
      endHz: 493.88,
      delaySeconds: 0,
      durationSeconds: 0.13,
      peakGain: 0.013
    },
    {
      type: 'sine',
      startHz: 554.37,
      endHz: 554.37,
      delaySeconds: 0.05,
      durationSeconds: 0.18,
      peakGain: 0.015
    }
  ]
};

const MASTER_GAIN = 0.72;
const GAIN_FLOOR = 0.0001;
const ATTACK_SECONDS = 0.007;
const RELEASE_PADDING_SECONDS = 0.015;
const MIN_CUE_GAP_MS = 70;
const MAX_ACTIVE_OSCILLATORS = 6;

type LegacyAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

const getAudioContextConstructor = (): typeof AudioContext | null => {
  if (typeof window === 'undefined') return null;
  return window.AudioContext ?? (window as LegacyAudioWindow).webkitAudioContext ?? null;
};

const getMonotonicTime = (): number => {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
};

export function ElegantSoundRuntime({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;

    let disposed = false;
    let context: AudioContext | null = null;
    let masterGain: GainNode | null = null;
    let resumePromise: Promise<boolean> | null = null;
    let lastCueAt = Number.NEGATIVE_INFINITY;
    const activeOscillators = new Set<OscillatorNode>();

    const createContext = (): AudioContext | null => {
      if (context && context.state !== 'closed') return context;
      const AudioContextConstructor = getAudioContextConstructor();
      if (!AudioContextConstructor) return null;

      try {
        const nextContext = new AudioContextConstructor();
        const nextMasterGain = nextContext.createGain();
        nextMasterGain.gain.value = MASTER_GAIN;
        nextMasterGain.connect(nextContext.destination);
        context = nextContext;
        masterGain = nextMasterGain;
        return nextContext;
      } catch {
        context = null;
        masterGain = null;
        return null;
      }
    };

    const resumeContext = (nextContext: AudioContext): Promise<boolean> => {
      if (nextContext.state === 'running') return Promise.resolve(true);
      if (nextContext.state === 'closed') return Promise.resolve(false);
      if (resumePromise) return resumePromise;

      resumePromise = nextContext
        .resume()
        .then(() => !disposed && nextContext.state === 'running')
        .catch(() => false)
        .finally(() => {
          resumePromise = null;
        });
      return resumePromise;
    };

    const unlockAudio = () => {
      if (disposed || document.hidden) return;
      const nextContext = createContext();
      if (!nextContext) return;
      void resumeContext(nextContext);
    };

    const scheduleCue = (type: ElegantSoundEventType) => {
      if (
        disposed ||
        document.hidden ||
        !context ||
        context.state !== 'running' ||
        !masterGain
      ) {
        return;
      }

      const tones = CUE_TONES[type];
      const nowMs = getMonotonicTime();
      if (nowMs - lastCueAt < MIN_CUE_GAP_MS) return;
      if (activeOscillators.size + tones.length > MAX_ACTIVE_OSCILLATORS) return;
      lastCueAt = nowMs;

      for (const tone of tones) {
        try {
          const oscillator = context.createOscillator();
          const envelope = context.createGain();
          const startsAt = context.currentTime + tone.delaySeconds;
          const endsAt = startsAt + tone.durationSeconds;
          const attackEndsAt = Math.min(endsAt, startsAt + ATTACK_SECONDS);

          oscillator.type = tone.type;
          oscillator.frequency.setValueAtTime(tone.startHz, startsAt);
          oscillator.frequency.exponentialRampToValueAtTime(tone.endHz, endsAt);

          envelope.gain.setValueAtTime(GAIN_FLOOR, startsAt);
          envelope.gain.exponentialRampToValueAtTime(tone.peakGain, attackEndsAt);
          envelope.gain.exponentialRampToValueAtTime(GAIN_FLOOR, endsAt);

          oscillator.connect(envelope);
          envelope.connect(masterGain);
          activeOscillators.add(oscillator);
          oscillator.addEventListener(
            'ended',
            () => {
              activeOscillators.delete(oscillator);
              oscillator.disconnect();
              envelope.disconnect();
            },
            { once: true }
          );
          oscillator.start(startsAt);
          oscillator.stop(endsAt + RELEASE_PADDING_SECONDS);
        } catch {
          // A cue is optional and must not affect its originating app action.
        }
      }
    };

    const unsubscribe = onElegantSound(({ type }) => {
      if (disposed || document.hidden || !context) return;
      if (context.state === 'running') {
        scheduleCue(type);
        return;
      }
      if (resumePromise) {
        void resumePromise.then((resumed) => {
          if (resumed) scheduleCue(type);
        });
      }
    });

    window.addEventListener('pointerdown', unlockAudio, { capture: true });
    window.addEventListener('keydown', unlockAudio, { capture: true });

    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener('pointerdown', unlockAudio, { capture: true });
      window.removeEventListener('keydown', unlockAudio, { capture: true });

      for (const oscillator of activeOscillators) {
        try {
          oscillator.stop();
        } catch {
          // The oscillator may already have ended.
        }
        try {
          oscillator.disconnect();
        } catch {
          // Ignore teardown failures from partially initialized Web Audio nodes.
        }
      }
      activeOscillators.clear();
      try {
        masterGain?.disconnect();
      } catch {
        // Ignore teardown failures from partially initialized Web Audio nodes.
      }
      if (context && context.state !== 'closed') {
        void context.close().catch(() => undefined);
      }
      masterGain = null;
      context = null;
    };
  }, [enabled]);

  return null;
}
