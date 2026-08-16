export type ElegantSoundEventType =
  | 'complete'
  | 'confirm'
  | 'undo'
  | 'remove'
  | 'preview';

export interface ElegantSoundEvent {
  type: ElegantSoundEventType;
}

type ElegantSoundListener = (event: ElegantSoundEvent) => void;

const listeners = new Set<ElegantSoundListener>();

/**
 * Announces a semantic UI result without coupling the caller to Web Audio or
 * the currently active theme. Sound listeners must never be able to interrupt
 * the action that emitted the event.
 */
export const emitElegantSound = (event: ElegantSoundEvent): void => {
  for (const listener of Array.from(listeners)) {
    try {
      listener(event);
    } catch {
      // Audio is an enhancement; a failed listener must remain invisible to the app.
    }
  }
};

export const onElegantSound = (listener: ElegantSoundListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
