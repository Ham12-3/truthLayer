/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Design harness for /design-review.
 *
 * Mounts the real side-panel App component against a mock WebSocket + mock
 * fetch so every screen state (empty → transcript → claim cards of every
 * verdict label, expanded card, settings drawer) is reachable without the
 * backend or extension runtime. Scene selected via ?scene= query param.
 */
import { createRoot } from 'react-dom/client';
import type {
  Claim,
  PanelEvent,
  Verdict,
  VerdictSource,
} from '@truthlayer/types';
import { App } from './App.js';

// ---------- Chrome extension API shim ----------
//
// useSettings references `chrome.storage?.local.get(...)` — the optional chain
// is on `.storage`, not on `chrome` itself, so without `chrome` declared as a
// global the first property access throws a ReferenceError. We register a
// minimal shim that mimics the parts the panel actually touches.

if (!(globalThis as any).chrome) {
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: (_key: string, cb: (r: Record<string, unknown>) => void) => cb({}),
        set: (_items: Record<string, unknown>) => {},
      },
    },
    sidePanel: {
      open: async () => {},
    },
    runtime: {
      getURL: (p: string) => p,
    },
  };
}

// ---------- Scene selector ----------

const params = new URLSearchParams(window.location.search);
const scene = params.get('scene') ?? 'default';

// ---------- Fixtures ----------

const NOW = Date.now();
const SESSION_ID = 'harness-session';

function source(
  url: string,
  publisher: string,
  title: string,
  snippet: string,
  tier: VerdictSource['tier'],
  publishedAt: string | null = '2024-04-17',
): VerdictSource {
  return { url, publisher, title, snippet, tier, publishedAt };
}

function claim(id: string, speaker: string | null, text: string): Claim {
  return {
    id,
    sessionId: SESSION_ID,
    speaker,
    spokenAt: NOW - 60_000,
    rawSentence: text,
    normalisedClaim: text,
    claimType: 'statistic',
    checkWorthiness: 88,
  };
}

function verdict(
  claimId: string,
  label: Verdict['verdict'],
  confidence: number,
  justification: string,
  bullets: string[],
  sources: VerdictSource[],
  missingContext: string | null = null,
  caveats: string | null = null,
): Verdict {
  return {
    claimId,
    verdict: label,
    confidence,
    oneLineJustification: justification,
    reasoningBullets: bullets,
    sources,
    missingContext,
    caveats,
    synthesisedAt: NOW,
  };
}

const ONS = source(
  'https://www.ons.gov.uk/economy/inflationandpriceindices',
  'ons.gov.uk',
  'CPI inflation',
  'The Consumer Prices Index rose by 2.3% in the 12 months to March 2024.',
  'primary',
);
const BBC = source(
  'https://www.bbc.co.uk/news/business-123',
  'bbc.co.uk',
  'UK inflation falls to 2.3%',
  'Inflation in the UK eased to 2.3% in the year to March.',
  'news',
);
const POLITIFACT = source(
  'https://www.politifact.com/factchecks/example',
  'PolitiFact',
  'Vaccines and autism',
  'Rated "False" after reviewing peer-reviewed literature.',
  'fact_checker',
);
const SNOPES = source(
  'https://www.snopes.com/fact-check/example',
  'Snopes',
  'Moon landing claim',
  'The moon landings were broadcast live from Apollo 11.',
  'fact_checker',
);
const WIKIPEDIA = source(
  'https://en.wikipedia.org/wiki/Example',
  'en.wikipedia.org',
  'Example topic',
  'Background context for the claim.',
  'other',
);

// Scripted event sequence — each scene plays a different slice.
function scriptFor(scene: string): Array<{ at: number; event: PanelEvent }> {
  const base: Array<{ at: number; event: PanelEvent }> = [
    { at: 100, event: { type: 'session_start', sessionId: SESSION_ID, at: NOW } },
  ];

  if (scene === 'empty') {
    return base; // just session_start, nothing else
  }

  // Default scene: transcript + claims of every label + speaker roster
  const transcripts: Array<{ at: number; event: PanelEvent }> = [
    {
      at: 250,
      event: {
        type: 'transcript',
        sessionId: SESSION_ID,
        isFinal: true,
        speaker: 's0',
        text: 'UK inflation hit 2.3% in March, the lowest since July 2021.',
        at: NOW - 45_000,
      },
    },
    {
      at: 350,
      event: {
        type: 'speaker_map',
        sessionId: SESSION_ID,
        speakers: ['s0'],
        at: NOW - 44_000,
      },
    },
    {
      at: 500,
      event: {
        type: 'transcript',
        sessionId: SESSION_ID,
        isFinal: true,
        speaker: 's1',
        text: 'Critics say the drop is misleading because core inflation is still above target.',
        at: NOW - 40_000,
      },
    },
    {
      at: 550,
      event: {
        type: 'speaker_map',
        sessionId: SESSION_ID,
        speakers: ['s0', 's1'],
        at: NOW - 39_000,
      },
    },
    {
      at: 700,
      event: {
        type: 'transcript',
        sessionId: SESSION_ID,
        isFinal: true,
        speaker: 's0',
        text: 'Vaccines cause autism.',
        at: NOW - 30_000,
      },
    },
    {
      at: 850,
      event: {
        type: 'transcript',
        sessionId: SESSION_ID,
        isFinal: false,
        speaker: 's0',
        text: 'And the moon landings were',
        at: NOW - 2_000,
      },
    },
  ];

  // Claims + verdicts of every label, ordered newest first after arrival.
  const claimFlow: Array<{ at: number; event: PanelEvent }> = [
    {
      at: 1000,
      event: {
        type: 'claim',
        sessionId: SESSION_ID,
        claim: claim('c1', 's0', 'UK inflation hit 2.3% in March.'),
        at: NOW - 44_500,
      },
    },
    {
      at: 1400,
      event: {
        type: 'verdict',
        sessionId: SESSION_ID,
        verdict: verdict(
          'c1',
          'mostly_true',
          82,
          'ONS confirms CPI rose 2.3% in March 2024, matching the claim.',
          [
            'ONS CPI data confirms 2.3% in March 2024.',
            'BBC News report corroborates.',
            'Core inflation, a separate measure, is higher.',
          ],
          [ONS, BBC],
          'Figure refers to headline CPI, not core inflation which was 4.2%.',
        ),
        synthesisedBy: 'sonnet',
        at: NOW - 43_500,
      },
    },
    {
      at: 1600,
      event: {
        type: 'claim',
        sessionId: SESSION_ID,
        claim: claim('c2', 's1', 'Core inflation is still above target.'),
        at: NOW - 39_500,
      },
    },
    {
      at: 1900,
      event: {
        type: 'verdict',
        sessionId: SESSION_ID,
        verdict: verdict(
          'c2',
          'mixed',
          58,
          'ONS shows core inflation at 4.2% vs 2% target; some dispute the target metric.',
          [
            'ONS core inflation stood at 4.2% in March 2024.',
            'BoE target is 2% on CPI, not core.',
          ],
          [ONS],
          null,
          'Some economists prefer median inflation; results differ.',
        ),
        synthesisedBy: 'sonnet',
        at: NOW - 38_500,
      },
    },
    {
      at: 2100,
      event: {
        type: 'claim',
        sessionId: SESSION_ID,
        claim: claim('c3', 's0', 'Vaccines cause autism.'),
        at: NOW - 29_500,
      },
    },
    {
      at: 2400,
      event: {
        type: 'verdict',
        sessionId: SESSION_ID,
        verdict: verdict(
          'c3',
          'false',
          95,
          'PolitiFact and Snopes both rate this claim false with extensive documentation.',
          [
            'Large-scale studies found no link between vaccines and autism.',
            'The original Lancet paper was retracted in 2010.',
            'PolitiFact and Snopes both rate this claim false.',
          ],
          [POLITIFACT, SNOPES],
        ),
        synthesisedBy: 'factcheck',
        at: NOW - 28_500,
      },
    },
    {
      at: 2600,
      event: {
        type: 'claim',
        sessionId: SESSION_ID,
        claim: claim(
          'c4',
          's1',
          'The moon landings were broadcast live from Apollo 11.',
        ),
        at: NOW - 15_000,
      },
    },
    {
      at: 2900,
      event: {
        type: 'verdict',
        sessionId: SESSION_ID,
        verdict: verdict(
          'c4',
          'true',
          96,
          'Historical record and archival broadcasts confirm the live broadcast on July 20 1969.',
          [
            'Apollo 11 lunar descent broadcast live by NASA.',
            'BBC, ABC, CBS all carried the live feed.',
          ],
          [SNOPES, WIKIPEDIA],
        ),
        synthesisedBy: 'sonnet',
        at: NOW - 14_000,
      },
    },
    {
      at: 3100,
      event: {
        type: 'claim',
        sessionId: SESSION_ID,
        claim: claim(
          'c5',
          's0',
          'My grandmother used to walk 30 miles to school.',
        ),
        at: NOW - 8_000,
      },
    },
    {
      at: 3400,
      event: {
        type: 'verdict',
        sessionId: SESSION_ID,
        verdict: verdict(
          'c5',
          'unverifiable',
          15,
          'No retrievable public evidence about this specific personal anecdote.',
          ['Personal anecdotes are generally not factually verifiable.'],
          [],
        ),
        synthesisedBy: 'sonnet',
        at: NOW - 7_000,
      },
    },
  ];

  if (scene === 'rate_limit') {
    return [
      ...base,
      ...transcripts.slice(0, 2),
      ...claimFlow.slice(0, 2),
      {
        at: 1500,
        event: {
          type: 'rate_limit',
          sessionId: SESSION_ID,
          perMinute: 30,
          current: 30,
          claimId: 'dropped',
          at: NOW - 2_000,
        },
      },
    ];
  }

  return [...base, ...transcripts, ...claimFlow];
}

// ---------- Mock WebSocket ----------

class MockWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState: number = 0;
  binaryType: BinaryType = 'arraybuffer';
  url: string;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string) {
    super();
    this.url = url;
    if (scene === 'offline') {
      // Simulate the backend being down: error + close, no open.
      setTimeout(() => {
        this.readyState = 3;
        this.dispatchEvent(new Event('error'));
        this.dispatchEvent(new Event('close'));
      }, 100);
      return;
    }
    setTimeout(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
      for (const { at, event } of scriptFor(scene)) {
        setTimeout(() => {
          if (this.readyState !== 1) return;
          this.dispatchEvent(
            new MessageEvent('message', { data: JSON.stringify(event) }),
          );
        }, at);
      }
    }, 100);
  }

  send(_: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    /* the panel pushes set_sensitivity etc — harness ignores */
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

(globalThis as any).WebSocket = MockWebSocket;

// ---------- Mock fetch (for reportClient) ----------

const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('/reports')) {
    return new Response(
      JSON.stringify({ ok: true, reportId: 'harness-report-id' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  return realFetch(input, init);
};

// ---------- Mount ----------

const container = document.getElementById('root');
if (!container) throw new Error('harness: missing #root');
createRoot(container).render(<App />);
