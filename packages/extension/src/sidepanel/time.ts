import { useEffect, useState } from 'react';

/**
 * Returns a terse "N ago" label for timestamps. No dependencies on date-fns
 * — the side panel only needs small granularity, so a hand-rolled ladder is
 * shorter and keeps bundle size honest.
 */
export function formatRelative(at: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - at);
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(at).toLocaleDateString();
}

/**
 * Force a re-render every `intervalMs` so relative timestamps stay fresh.
 * Cheap (one state tick); stops on unmount.
 */
export function useTicker(intervalMs: number = 30_000): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return tick;
}
