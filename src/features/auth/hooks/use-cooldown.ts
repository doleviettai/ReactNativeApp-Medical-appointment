import { useEffect, useState } from 'react';

/** The server refuses a second email to the same address within a minute. */
export const RESEND_SECONDS = 60;

/** Counts down to 0: `[secondsLeft, restart]`. */
export function useCooldown(initial = 0): [number, (seconds: number) => void] {
  const [left, setLeft] = useState(initial);
  useEffect(() => {
    if (!left) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return [left, setLeft];
}
