import type { Claim, VerdictLabel } from '@truthlayer/types';
import { normaliseVerdict } from './verdict-map.js';

const ENDPOINT = 'https://factchecktools.googleapis.com/v1alpha1/claims:search';
const DEFAULT_TIMEOUT_MS = 2_000;
const DEFAULT_PAGE_SIZE = 5;

export type FactCheckReview = {
  publisher: string;
  publisherSite: string | null;
  url: string;
  title: string;
  textualRating: string;
  normalisedVerdict: VerdictLabel;
  reviewDate: string | null;
  languageCode: string | null;
};

export type FactCheckHit = {
  claimId: string;
  matchedClaim: string;
  matchedClaimant: string | null;
  reviews: FactCheckReview[];
};

export type GoogleFactCheckClientOptions = {
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  pageSize?: number;
  languageCode?: string;
};

type RawClaimReview = {
  publisher?: { name?: string; site?: string };
  url?: string;
  title?: string;
  reviewDate?: string;
  textualRating?: string;
  languageCode?: string;
};

type RawClaim = {
  text?: string;
  claimant?: string;
  claimReview?: RawClaimReview[];
};

type RawResponse = {
  claims?: RawClaim[];
};

export class GoogleFactCheckClient {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly pageSize: number;
  private readonly languageCode: string;

  constructor(private readonly options: GoogleFactCheckClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    this.languageCode = options.languageCode ?? 'en';
  }

  async lookup(claim: Claim): Promise<FactCheckHit | null> {
    const query = (claim.normalisedClaim || claim.rawSentence).trim();
    if (!query) return null;

    const url = new URL(ENDPOINT);
    url.searchParams.set('query', query);
    url.searchParams.set('languageCode', this.languageCode);
    url.searchParams.set('pageSize', String(this.pageSize));
    url.searchParams.set('key', this.options.apiKey);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`fact-check API ${res.status}: ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as RawResponse;
    return mapResponse(claim.id, data);
  }
}

function mapResponse(claimId: string, data: RawResponse): FactCheckHit | null {
  const top = data.claims?.[0];
  const reviewsRaw = top?.claimReview ?? [];
  if (!top || reviewsRaw.length === 0) return null;

  const reviews: FactCheckReview[] = [];
  for (const r of reviewsRaw) {
    if (!r.url || !r.textualRating) continue;
    reviews.push({
      publisher: r.publisher?.name ?? 'Unknown publisher',
      publisherSite: r.publisher?.site ?? null,
      url: r.url,
      title: r.title ?? '',
      textualRating: r.textualRating,
      normalisedVerdict: normaliseVerdict(r.textualRating),
      reviewDate: r.reviewDate ?? null,
      languageCode: r.languageCode ?? null,
    });
  }

  if (reviews.length === 0) return null;

  return {
    claimId,
    matchedClaim: top.text ?? '',
    matchedClaimant: top.claimant ?? null,
    reviews,
  };
}
