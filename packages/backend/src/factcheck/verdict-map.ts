import type { VerdictLabel } from '@truthlayer/types';

/**
 * Map Google Fact Check Tools' free-text `textualRating` to our typed
 * VerdictLabel. Order matters: check more specific phrases first (e.g.
 * "mostly false" before "false").
 */
export function normaliseVerdict(rating: string): VerdictLabel {
  const r = rating.toLowerCase().trim();
  if (!r) return 'unverifiable';

  if (/mostly\s+false|mostly\s+wrong|three\s+pinocchios/.test(r)) return 'mostly_false';
  if (/mostly\s+true|mostly\s+correct/.test(r)) return 'mostly_true';
  if (/half[-\s]true|mixed|partly\s+true|partially\s+true/.test(r)) return 'mixed';
  if (/pants\s*on\s*fire|four\s+pinocchios|\bfalse\b|\bwrong\b|\bincorrect\b|\bfake\b/.test(r))
    return 'false';
  if (/\btrue\b|\bcorrect\b|\baccurate\b/.test(r)) return 'true';
  return 'unverifiable';
}
