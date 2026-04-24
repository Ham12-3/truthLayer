import type { Verdict, VerdictSynthesisSource } from '@truthlayer/types';

export type CachedVerdict = {
  verdict: Verdict;
  synthesisedBy: VerdictSynthesisSource;
  cachedAt: number;
};

export interface Cache {
  readonly backend: 'in-memory' | 'redis';
  get(key: string): Promise<CachedVerdict | null>;
  set(
    key: string,
    value: CachedVerdict,
    ttlSeconds: number,
  ): Promise<void>;
  close?(): Promise<void>;
}
