import type { Cache, CachedVerdict } from './types.js';

type Entry = {
  value: CachedVerdict;
  expiresAt: number;
};

/**
 * Process-local cache with TTL expiry. Satisfies the "replay the same clip
 * twice" acceptance within one backend run. Persistence across restarts is
 * the RedisCache's job.
 */
export class InMemoryCache implements Cache {
  readonly backend = 'in-memory' as const;
  private readonly store = new Map<string, Entry>();

  async get(key: string): Promise<CachedVerdict | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(
    key: string,
    value: CachedVerdict,
    ttlSeconds: number,
  ): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  /** For tests and logging. Not part of the Cache interface. */
  get size(): number {
    return this.store.size;
  }
}
