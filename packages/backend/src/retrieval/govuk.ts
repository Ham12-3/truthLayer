import {
  type Passage,
  type Retriever,
  publisherFromUrl,
  tierFromUrl,
} from './types.js';

const ENDPOINT = 'https://www.gov.uk/api/search.json';
const DEFAULT_COUNT = 5;
const SNIPPET_LIMIT = 600;

export type GovUkRetrieverOptions = {
  count?: number;
  fetchImpl?: typeof fetch;
};

type GovUkResult = {
  title?: string;
  link?: string;
  description?: string;
  public_timestamp?: string;
  organisations?: Array<{ title?: string }>;
};

type GovUkResponse = {
  results?: GovUkResult[];
};

export class GovUkRetriever implements Retriever {
  readonly name = 'govuk';
  private readonly fetchImpl: typeof fetch;
  private readonly count: number;

  constructor(options: GovUkRetrieverOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.count = options.count ?? DEFAULT_COUNT;
  }

  async retrieve(query: string, signal: AbortSignal): Promise<Passage[]> {
    const url = new URL(ENDPOINT);
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(this.count));

    const res = await this.fetchImpl(url.toString(), { signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`govuk ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as GovUkResponse;
    const results = data.results ?? [];

    const passages: Passage[] = [];
    results.forEach((r, idx) => {
      if (!r.link) return;
      const fullUrl = r.link.startsWith('http') ? r.link : `https://www.gov.uk${r.link}`;
      const orgName = r.organisations?.[0]?.title;
      passages.push({
        publisher: orgName ? `${orgName} (gov.uk)` : publisherFromUrl(fullUrl),
        title: r.title ?? '',
        url: fullUrl,
        snippet: (r.description ?? '').slice(0, SNIPPET_LIMIT),
        publishedAt: r.public_timestamp ?? null,
        tier: tierFromUrl(fullUrl),
        // gov.uk does not return a relevance score; use inverse rank.
        score: 1 - idx / Math.max(results.length, 1),
        retriever: this.name,
      });
    });
    return passages;
  }
}
