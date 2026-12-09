import { useEffect, useState } from 'react';

/** Seconds remaining, ticking down to 0. Call `start(seconds)` to begin (e.g. resend cooldowns, rate limits). */
export function useCountdown() {
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    const timer =
      remaining > 0 ? setTimeout(() => setRemaining((value) => value - 1), 1000) : undefined;
    return () => clearTimeout(timer);
  }, [remaining]);

  return { remaining, start: setRemaining };
}
