import type { SourceTier } from '@truthlayer/types';
import { type Passage, type Retriever, normaliseUrl } from './types.js';

const DEFAULT_TIMEOUT_MS = 3_500;
const DEFAULT_MAX_PASSAGES = 10;

const TIER_WEIGHT: Record<SourceTier, number> = {
  primary: 4,
  fact_checker: 3,
  news: 2,
  other: 1,
};

export type RetrievalServiceOptions = {
  retrievers: Retriever[];
  timeoutMs?: number;
  maxPassages?: number;
  onRetrieverError?: (name: string, err: unknown) => void;
};

export class RetrievalService {
  private readonly retrievers: Retriever[];
  private readonly timeoutMs: number;
  private readonly maxPassages: number;
  private readonly onRetrieverError?: (name: string, err: unknown) => void;

  constructor(options: RetrievalServiceOptions) {
    this.retrievers = options.retrievers;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxPassages = options.maxPassages ?? DEFAULT_MAX_PASSAGES;
    this.onRetrieverError = options.onRetrieverError;
  }

  get retrieverNames(): string[] {
    return this.retrievers.map((r) => r.name);
  }

  async retrieve(query: string): Promise<Passage[]> {
    if (this.retrievers.length === 0) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const settled = await Promise.allSettled(
        this.retrievers.map((r) => r.retrieve(trimmed, controller.signal)),
      );
      const all: Passage[] = [];
      settled.forEach((result, i) => {
        const retriever = this.retrievers[i];
        if (!retriever) return;
        if (result.status === 'fulfilled') {
          all.push(...result.value);
        } else {
          this.onRetrieverError?.(retriever.name, result.reason);
        }
      });
      return rankAndDedupe(all, this.maxPassages);
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function rankAndDedupe(passages: Passage[], limit: number): Passage[] {
  const byUrl = new Map<string, Passage>();
  for (const p of passages) {
    const key = normaliseUrl(p.url);
    const existing = byUrl.get(key);
    if (!existing || rank(p) > rank(existing)) {
      byUrl.set(key, p);
    }
  }
  return [...byUrl.values()]
    .sort((a, b) => rank(b) - rank(a) || a.url.localeCompare(b.url))
    .slice(0, limit);
}

function rank(p: Passage): number {
  // tier is the dominant axis; score breaks ties within a tier.
  return TIER_WEIGHT[p.tier] * 1000 + clamp01(p.score);
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  return Math.max(0, Math.min(1, v));
}
