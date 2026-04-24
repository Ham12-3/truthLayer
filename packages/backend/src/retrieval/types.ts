import type { SourceTier } from '@truthlayer/types';

export type Passage = {
  publisher: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  tier: SourceTier;
  score: number;
  retriever: string;
};

export interface Retriever {
  readonly name: string;
  retrieve(query: string, signal: AbortSignal): Promise<Passage[]>;
}

export const PRIMARY_DOMAINS: readonly string[] = [
  'ons.gov.uk',
  'gov.uk',
  'cdc.gov',
  'ec.europa.eu',
  'who.int',
  'nih.gov',
  'nasa.gov',
  'census.gov',
  'bls.gov',
  'europa.eu',
];

const TIER_MAP: Record<string, SourceTier> = {};
for (const d of PRIMARY_DOMAINS) TIER_MAP[d] = 'primary';
TIER_MAP['snopes.com'] = 'fact_checker';
TIER_MAP['politifact.com'] = 'fact_checker';
TIER_MAP['fullfact.org'] = 'fact_checker';
TIER_MAP['factcheck.org'] = 'fact_checker';
TIER_MAP['bbc.co.uk'] = 'news';
TIER_MAP['bbc.com'] = 'news';
TIER_MAP['nytimes.com'] = 'news';
TIER_MAP['ft.com'] = 'news';
TIER_MAP['theguardian.com'] = 'news';
TIER_MAP['reuters.com'] = 'news';
TIER_MAP['washingtonpost.com'] = 'news';
TIER_MAP['apnews.com'] = 'news';

export function tierFromUrl(url: string): SourceTier {
  const host = safeHost(url);
  if (!host) return 'other';
  if (TIER_MAP[host]) return TIER_MAP[host];
  // match suffix (e.g. www.ons.gov.uk -> ons.gov.uk)
  for (const domain of Object.keys(TIER_MAP)) {
    if (host === domain || host.endsWith(`.${domain}`)) return TIER_MAP[domain]!;
  }
  return 'other';
}

export function publisherFromUrl(url: string): string {
  const host = safeHost(url);
  if (!host) return 'Unknown';
  return host.replace(/^www\./, '');
}

export function normaliseUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    let pathname = u.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
    return `${u.origin}${pathname}${u.search}`.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}
