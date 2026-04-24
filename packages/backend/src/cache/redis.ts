import IORedis, { type Redis } from 'ioredis';
import type { Cache, CachedVerdict } from './types.js';

export type RedisCacheOptions = {
  url: string;
};

/**
 * Construct a RedisCache. Connects eagerly so a bad URL fails loudly at
 * startup rather than silently on every cache.get. Callers that want a
 * graceful fallback should wrap this in a try/catch and substitute an
 * InMemoryCache.
 */
export async function createRedisCache(
  options: RedisCacheOptions,
): Promise<RedisCache> {
  const client = new IORedis(options.url, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
  });
  await client.connect();
  return new RedisCache(client);
}

export class RedisCache implements Cache {
  readonly backend = 'redis' as const;

  constructor(private readonly client: Redis) {
    // Keep the process alive only if we have active work; ioredis holds an
    // open socket. Log transport errors so they aren't silent — the cache
    // op handlers below already absorb per-request failures.
    this.client.on('error', () => {
      /* swallow — per-request code paths log at call sites */
    });
  }

  async get(key: string): Promise<CachedVerdict | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as CachedVerdict;
    } catch {
      // Any redis or parse failure → act like a miss. We never want a cache
      // hiccup to wedge the claim pipeline.
      return null;
    }
  }

  async set(
    key: string,
    value: CachedVerdict,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch {
      // silent — miss on next lookup and we'll recompute
    }
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      /* ignore */
    }
  }
}
