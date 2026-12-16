import { useEffect, useState } from "react";

interface CountUpProps {
  value: number;
  delayMs?: number;
  durationMs?: number;
  reduceMotion: boolean;
}

/** Counts a score up to its final value. The final number is always the real score. */
export function CountUp({ value, delayMs = 0, durationMs = 900, reduceMotion }: CountUpProps) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (reduceMotion) return;
    let frame = 0;
    const startAt = performance.now() + delayMs;
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - startAt) / durationMs));
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(Math.round(value * eased));
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [value, delayMs, durationMs, reduceMotion]);

  return <>{(reduceMotion ? value : shown).toLocaleString()}</>;
}
