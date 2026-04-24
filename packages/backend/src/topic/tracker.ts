const DEFAULT_REFRESH_AFTER_N_CLAIMS = 5;
const DEFAULT_MIN_CLAIMS_BEFORE_FIRST = 2;
const DEFAULT_REFRESH_COOLDOWN_MS = 30_000;

export type TopicInferFn = (transcript: string) => Promise<string>;

/**
 * Tracks "what this conversation is about" per session. Refreshes via a cheap
 * Haiku call every `refreshAfterNClaims` new detected claims, but never
 * sooner than `refreshCooldownMs` since the last refresh — so a dense news
 * clip firing 10 claims in 20 s doesn't thrash the model.
 *
 * Refresh is always fire-and-forget. If the call is slow or errors, the
 * tracker stays on the previous topic (or null) and the next batch tries
 * again once the cooldown lapses.
 */
export class TopicTracker {
  private topic: string | null = null;
  private claimsSinceRefresh = 0;
  private claimsEverSeen = 0;
  private lastRefreshAt = 0;
  private refreshInFlight = false;

  constructor(
    private readonly refreshAfterNClaims: number = DEFAULT_REFRESH_AFTER_N_CLAIMS,
    private readonly minClaimsBeforeFirst: number = DEFAULT_MIN_CLAIMS_BEFORE_FIRST,
    private readonly refreshCooldownMs: number = DEFAULT_REFRESH_COOLDOWN_MS,
  ) {}

  markClaim(): void {
    this.claimsSinceRefresh++;
    this.claimsEverSeen++;
  }

  current(): string | null {
    return this.topic;
  }

  /**
   * Ready for a refresh call?
   *   - Never while one is in flight.
   *   - Never below `minClaimsBeforeFirst` detected claims total.
   *   - If no topic yet, fire on every new claim above the min floor.
   *   - If a topic exists, require `refreshAfterNClaims` new claims since
   *     the last refresh AND the cooldown to have lapsed.
   */
  shouldRefresh(now: number = Date.now()): boolean {
    if (this.refreshInFlight) return false;
    if (this.claimsEverSeen < this.minClaimsBeforeFirst) return false;
    // First-ever refresh: no cooldown gate — the min-claims floor is enough.
    if (this.lastRefreshAt === 0) return true;
    if (this.topic === null) {
      return now - this.lastRefreshAt >= this.refreshCooldownMs;
    }
    if (this.claimsSinceRefresh < this.refreshAfterNClaims) return false;
    return now - this.lastRefreshAt >= this.refreshCooldownMs;
  }

  /**
   * Invoke the inference function and update internal state. Fire-and-forget
   * from the caller's POV — errors are swallowed into the returned Promise.
   * `UNKNOWN` responses (Haiku's no-signal output) leave the topic unchanged.
   */
  async refresh(
    inferFn: TopicInferFn,
    transcript: string,
    now: number = Date.now(),
  ): Promise<void> {
    if (this.refreshInFlight) return;
    this.refreshInFlight = true;
    this.lastRefreshAt = now;
    try {
      const t = (await inferFn(transcript)).trim();
      if (t && t.toUpperCase() !== 'UNKNOWN') {
        this.topic = t;
        this.claimsSinceRefresh = 0;
      }
    } catch {
      /* swallow — previous topic (or null) remains authoritative */
    } finally {
      this.refreshInFlight = false;
    }
  }
}
