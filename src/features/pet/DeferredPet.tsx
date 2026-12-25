import { useEffect, useState, type ComponentProps } from 'react';
import type { AppPet } from './AppPet';

// The pet is optional. A failed chunk download must leave the task list usable.
export function DeferredPet(props: ComponentProps<typeof AppPet>) {
  const [Pet, setPet] = useState<typeof AppPet | null>(null);
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => {
    if (!props.enabled || !visible || Pet) return;
    let active = true;
    const load = async () => {
      try {
        const { AppPet } = await import('./AppPet');
        if (active) setPet(() => AppPet);
      } catch {
        if (active) window.addEventListener('online', load, { once: true });
      }
    };
    const idle = typeof window.requestIdleCallback === 'function';
    const timer = idle
      ? window.requestIdleCallback(load, { timeout: 1500 })
      : window.setTimeout(load, 250);
    return () => {
      active = false;
      if (idle) window.cancelIdleCallback(timer);
      else window.clearTimeout(timer);
      window.removeEventListener('online', load);
    };
  }, [props.enabled, visible, Pet]);

  return props.enabled && visible && Pet ? <Pet {...props} /> : null;
}
