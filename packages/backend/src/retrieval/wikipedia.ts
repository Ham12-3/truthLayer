import { type Passage, type Retriever } from './types.js';

const ENDPOINT = 'https://en.wikipedia.org/w/rest.php/v1/search/page';
const DEFAULT_LIMIT = 3;
const SNIPPET_LIMIT = 600;

export type WikipediaRetrieverOptions = {
  limit?: number;
  fetchImpl?: typeof fetch;
};

type WikipediaPage = {
  key?: string;
  title?: string;
  excerpt?: string;
  description?: string;
};

type WikipediaResponse = {
  pages?: WikipediaPage[];
};

export class WikipediaRetriever implements Retriever {
  readonly name = 'wikipedia';
  private readonly fetchImpl: typeof fetch;
  private readonly limit: number;

  constructor(options: WikipediaRetrieverOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.limit = options.limit ?? DEFAULT_LIMIT;
  }

  async retrieve(query: string, signal: AbortSignal): Promise<Passage[]> {
    const url = new URL(ENDPOINT);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(this.limit));

    const res = await this.fetchImpl(url.toString(), {
      headers: {
        // Wikipedia's REST API wants a descriptive UA.
        'user-agent': 'TruthLayer/0.1 (https://github.com/; contact@truthlayer.local)',
      },
      signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`wikipedia ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as WikipediaResponse;
    const pages = data.pages ?? [];

    const passages: Passage[] = [];
    pages.forEach((p, idx) => {
      if (!p.key) return;
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}`;
      const snippet = stripHtml(p.excerpt ?? '').slice(0, SNIPPET_LIMIT) ||
        (p.description ?? '').slice(0, SNIPPET_LIMIT);
      passages.push({
        publisher: 'Wikipedia',
        title: p.title ?? p.key,
        url: pageUrl,
        snippet,
        publishedAt: null,
        tier: 'other',
        score: 1 - idx / Math.max(pages.length, 1),
        retriever: this.name,
      });
    });
    return passages;
  }
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}
