import type {
  Claim,
  Verdict,
  VerdictLabel,
  VerdictSource,
} from '@truthlayer/types';
import type { FactCheckHit } from '../factcheck/client.js';

/**
 * Convert a Google Fact Check Tools hit into a typed Verdict, so downstream
 * handling is uniform across the fact-check path and the Sonnet synthesis path.
 * Confidence weights agreement across reviews; disagreement downgrades to
 * `mixed` with a caveat.
 */
export function verdictFromFactCheck(
  claim: Claim,
  hit: FactCheckHit,
): Verdict {
  const labels = hit.reviews.map((r) => r.normalisedVerdict);
  const first = labels[0];
  const allAgree = first !== undefined && labels.every((l) => l === first);
  const dominant: VerdictLabel = allAgree && first ? first : 'mixed';

  // Agreement + review count both signal confidence. Cap at 85 — we're still
  // inheriting someone else's judgment, not synthesising from primary evidence.
  const confidence = allAgree ? Math.min(85, 60 + hit.reviews.length * 5) : 55;

  const firstReview = hit.reviews[0];
  const leadPublisher = firstReview?.publisher ?? 'fact-checker';
  const leadRating = firstReview?.textualRating ?? dominant;
  const oneLine = allAgree
    ? `${leadPublisher} rated the claim "${leadRating}"${
        hit.reviews.length > 1
          ? ` (${hit.reviews.length} fact-checkers agree)`
          : ''
      }.`
    : `${hit.reviews.length} fact-checkers reached different conclusions.`;

  const bullets = hit.reviews.map(
    (r) =>
      `${r.publisher}: "${r.textualRating}"${
        r.reviewDate ? ` (${r.reviewDate})` : ''
      }`,
  );

  // Schema wants 2–4 bullets. Pad with a generic note when only one review exists.
  const reasoningBullets =
    bullets.length >= 2
      ? bullets.slice(0, 4)
      : [
          ...bullets,
          'This verdict is based on the cited fact-check review.',
        ];

  const sources: VerdictSource[] = hit.reviews.map((r) => ({
    url: r.url,
    publisher: r.publisher,
    title: r.title || `${r.publisher} fact check`,
    publishedAt: r.reviewDate,
    snippet: r.textualRating,
    tier: 'fact_checker',
  }));

  return {
    claimId: claim.id,
    verdict: dominant,
    confidence,
    oneLineJustification: oneLine,
    reasoningBullets,
    sources,
    missingContext: null,
    caveats: allAgree
      ? null
      : 'Fact-checkers disagreed — see individual ratings.',
    synthesisedAt: Date.now(),
  };
}
