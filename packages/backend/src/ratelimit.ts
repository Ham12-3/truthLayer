export const DEFAULT_WINDOW_MS = 60_000;
export const DEFAULT_MAX_PER_WINDOW = 30;

/**
 * Rolling-window limiter. Keyed by session id — one bad clip can't starve
 * another session. Entries older than `windowMs` are pruned lazily on each
 * `allow()` / `current()` call so memory stays O(active sessions × limit).
 */
export class RateLimiter {
  private readonly windows = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number = DEFAULT_WINDOW_MS,
    private readonly maxPerWindow: number = DEFAULT_MAX_PER_WINDOW,
  ) {}

  /** Accepts the action and records it. Returns false if already at cap. */
  allow(sessionId: string, now: number = Date.now()): boolean {
    const recent = this.prune(sessionId, now);
    if (recent.length >= this.maxPerWindow) {
      return false;
    }
    recent.push(now);
    this.windows.set(sessionId, recent);
    return true;
  }

  /** Number of tokens consumed in the current window, post-prune. */
  current(sessionId: string, now: number = Date.now()): number {
    return this.prune(sessionId, now).length;
  }

  /** Drop all counters for a session (e.g. on close). */
  clear(sessionId: string): void {
    this.windows.delete(sessionId);
  }

  get maxPerMinute(): number {
    return this.maxPerWindow;
  }

  private prune(sessionId: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const list = this.windows.get(sessionId);
    if (!list) return [];
    const recent = list.filter((t) => t > cutoff);
    if (recent.length === 0) {
      this.windows.delete(sessionId);
    } else if (recent.length !== list.length) {
      this.windows.set(sessionId, recent);
    }
    return recent;
  }
}
