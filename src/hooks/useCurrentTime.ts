import { useEffect, useState } from 'react';

export function startClock(
  onTick: (timestamp: number) => void,
  focusTarget: EventTarget,
  visibilityTarget: EventTarget
) {
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    clearTimeout(timer);
    const now = Date.now();
    onTick(now);
    // Align with minute boundaries, including local midnight and minute-based deadlines.
    timer = setTimeout(tick, 60_000 - (now % 60_000) + 1);
  };
  tick();
  focusTarget.addEventListener('focus', tick);
  visibilityTarget.addEventListener('visibilitychange', tick);
  return () => {
    clearTimeout(timer);
    focusTarget.removeEventListener('focus', tick);
    visibilityTarget.removeEventListener('visibilitychange', tick);
  };
}

export function useCurrentTime() {
  const [timestamp, setTimestamp] = useState(Date.now);
  useEffect(() => startClock(setTimestamp, window, document), []);
  return timestamp;
}
