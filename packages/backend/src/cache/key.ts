import { createHash } from 'node:crypto';
import type { Claim, PreferredSources } from '@truthlayer/types';

const KEY_VERSION = 'v1';

/**
 * Canonical cache key for a claim under the current preferred-sources setting.
 *
 * Cosmetic differences (case, punctuation, inner whitespace) collapse to the
 * same key so a replay of the same sentence hits the cache even if Deepgram
 * formats it slightly differently between runs. The preferred-sources mode is
 * part of the key because switching it changes which passages Sonnet saw and
 * therefore which verdict is valid.
 */
export function claimCacheKey(
  claim: Claim,
  mode: PreferredSources,
): string {
  const canonical = normaliseForKey(claim.normalisedClaim || claim.rawSentence);
  const hash = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  return `tl:${KEY_VERSION}:claim:${mode}:${hash}`;
}

function normaliseForKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’“”]/g, "'") // curly quotes → straight
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // strip punctuation
    .replace(/\s+/g, ' ')
    .trim();
}
