import type {
  Claim,
  Verdict,
  VerdictSynthesisSource,
} from '@truthlayer/types';

export type RegistryEntry = {
  claim: Claim;
  verdict: Verdict;
  synthesisedBy: VerdictSynthesisSource;
  at: number;
};

const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes
const DEFAULT_MIN_JACCARD = 0.15;
const DEFAULT_K = 3;

/**
 * Per-session ledger of claims-with-verdicts. Gives the synthesiser a
 * limited view of prior rulings so it can:
 *   - reinforce a consistent verdict on a repeated-but-rephrased claim
 *   - flag self-contradictions ("earlier this session a similar claim
 *     was rated false")
 *   - avoid the default behaviour of treating every claim as standalone
 *
 * Ranking is Jaccard similarity on stopword-free token sets. Simple,
 * fast, good enough for v1 — embeddings are a follow-up.
 */
export class ClaimRegistry {
  private readonly entries: RegistryEntry[] = [];

  constructor(
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
    private readonly maxAgeMs: number = DEFAULT_MAX_AGE_MS,
  ) {}

  add(entry: RegistryEntry): void {
    this.entries.push(entry);
    this.prune(entry.at);
  }

  /**
   * Return the top `limit` prior entries whose Jaccard similarity with the
   * given claim is ≥ `minJaccard`. Self-matches excluded by id.
   */
  findRelated(
    claim: Claim,
    limit: number = DEFAULT_K,
    minJaccard: number = DEFAULT_MIN_JACCARD,
    now: number = Date.now(),
  ): RegistryEntry[] {
    this.prune(now);
    const target = tokenize(claim.normalisedClaim || claim.rawSentence);
    if (target.size === 0) return [];

    const scored: Array<{ entry: RegistryEntry; score: number }> = [];
    for (const e of this.entries) {
      if (e.claim.id === claim.id) continue;
      const score = jaccard(
        target,
        tokenize(e.claim.normalisedClaim || e.claim.rawSentence),
      );
      if (score >= minJaccard) scored.push({ entry: e, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.entry);
  }

  get size(): number {
    return this.entries.length;
  }

  private prune(now: number): void {
    const cutoff = now - this.maxAgeMs;
    while (this.entries.length > 0 && this.entries[0]!.at < cutoff) {
      this.entries.shift();
    }
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
  }
}

// ---------------------------------------------------------------------------
// Tokeniser — intentionally naive. Good enough for rough overlap; embeddings
// are the follow-up once we need semantic similarity across paraphrases.
// ---------------------------------------------------------------------------

const STOPWORDS = new Set<string>([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on', 'at',
  'by', 'for', 'with', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'can',
  'could', 'should', 'may', 'might', 'must', 'this', 'that', 'these', 'those',
  'it', 'its', 'they', 'them', 'their', 'there', 'here', 'what', 'which',
  'who', 'whom', 'whose', 'when', 'where', 'why', 'how', 'than', 'then', 'too',
  'also', 'not', 'no', 'yes', 'so', 'very', 'just', 'only', 'some', 'any',
  'all', 'each', 'every', 'other', 'about', 'into', 'over', 'out',
]);

export function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w)),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}
