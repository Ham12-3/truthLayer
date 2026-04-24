import {
  type Passage,
  type Retriever,
  PRIMARY_DOMAINS,
  publisherFromUrl,
  tierFromUrl,
} from './types.js';

const ENDPOINT = 'https://api.tavily.com/search';
const DEFAULT_MAX_RESULTS = 5;
const SNIPPET_LIMIT = 600;

export type TavilyRetrieverOptions = {
  apiKey: string;
  mode: 'general' | 'primary';
  maxResults?: number;
  fetchImpl?: typeof fetch;
};

type TavilyResult = {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
  published_date?: string;
};

type TavilyResponse = {
  results?: TavilyResult[];
};

export class TavilyRetriever implements Retriever {
  readonly name: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxResults: number;

  constructor(private readonly options: TavilyRetrieverOptions) {
    this.name = `tavily-${options.mode}`;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS;
  }

  async retrieve(query: string, signal: AbortSignal): Promise<Passage[]> {
    const body: Record<string, unknown> = {
      api_key: this.options.apiKey,
      query,
      max_results: this.maxResults,
      search_depth: 'basic',
    };
    if (this.options.mode === 'primary') {
      body.include_domains = [...PRIMARY_DOMAINS];
    }

    const res = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`tavily ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as TavilyResponse;
    const results = data.results ?? [];

    const passages: Passage[] = [];
    for (const r of results) {
      if (!r.url) continue;
      passages.push({
        publisher: publisherFromUrl(r.url),
        title: r.title ?? '',
        url: r.url,
        snippet: (r.content ?? '').slice(0, SNIPPET_LIMIT),
        publishedAt: r.published_date ?? null,
        tier: tierFromUrl(r.url),
        score: typeof r.score === 'number' ? r.score : 0,
        retriever: this.name,
      });
    }
    return passages;
  }
}
