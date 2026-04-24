import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';

// Find the nearest `.env` / `.env.local` walking upward from this source file,
// so env loading works regardless of which directory `tsx` was launched from
// (npm workspaces run package scripts with cwd = package dir, not repo root).
const here = dirname(fileURLToPath(import.meta.url));

function findUp(name: string, maxDepth = 6): string | null {
  let dir = here;
  for (let i = 0; i < maxDepth; i++) {
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const envPath = findUp('.env');
if (envPath) loadEnv({ path: envPath });
const envLocalPath = findUp('.env.local');
if (envLocalPath) loadEnv({ path: envLocalPath, override: true });

import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { RawData, WebSocket } from 'ws';
import type { Claim, Verdict } from '@truthlayer/types';
import { WavFileWriter } from './audio/wav-writer.js';
import {
  createTranscriptionClient,
  pickProvider,
} from './transcription/factory.js';
import { ClaudeHaikuClassifier } from './claims/classifier.js';
import { ClaimDetector, dominantSpeaker } from './claims/detector.js';
import { TranscriptWindow } from './claims/transcript-window.js';
import { ClaimRegistry } from './claims/registry.js';
import { TopicTracker } from './topic/tracker.js';
import { GoogleFactCheckClient } from './factcheck/client.js';
import { RetrievalService } from './retrieval/service.js';
import { TavilyRetriever } from './retrieval/tavily.js';
import { GovUkRetriever } from './retrieval/govuk.js';
import { WikipediaRetriever } from './retrieval/wikipedia.js';
import type { Passage, Retriever } from './retrieval/types.js';
import {
  ClaudeSonnetSynthesiser,
  type SynthesiserUsage,
} from './verdict/synthesiser.js';
import { verdictFromFactCheck } from './verdict/from-factcheck.js';
import { PanelBroadcast } from './panel/broadcast.js';
import { SpeakerRoster } from './panel/speakers.js';
import {
  allowedTiers,
  applyControlMessage,
  backendSettings,
  parseControlMessage,
} from './settings.js';
import type { Cache } from './cache/types.js';
import { InMemoryCache } from './cache/in-memory.js';
import { CacheStats } from './cache/stats.js';
import { claimCacheKey } from './cache/key.js';
import { RateLimiter } from './ratelimit.js';
import type { ReportStore } from './reports/store.js';
import { JsonlReportStore } from './reports/jsonl.js';
import type { ReportRequest, ReportResponse } from '@truthlayer/types';

const server = Fastify({ logger: true });
await server.register(websocket);

const RECORDINGS_DIR = process.env.RECORDINGS_DIR ?? 'recordings';
const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;
const DEEPGRAM_MODEL = process.env.DEEPGRAM_MODEL;
const WHISPER_URL = process.env.WHISPER_URL;
const WHISPER_FLUSH_MS = Number(process.env.WHISPER_FLUSH_MS ?? 3_000);
const TRANSCRIPTION_PROVIDER = pickProvider({
  TRANSCRIPTION_PROVIDER: process.env.TRANSCRIPTION_PROVIDER,
  WHISPER_URL,
  DEEPGRAM_API_KEY,
});
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const HAIKU_MODEL = process.env.HAIKU_MODEL;
const SONNET_MODEL = process.env.SONNET_MODEL;
const GOOGLE_FACT_CHECK_API_KEY = process.env.GOOGLE_FACT_CHECK_API_KEY;
const TAVILY_API_KEY = process.env.TAVILY_API_KEY;
const REDIS_URL = process.env.REDIS_URL;
const CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours per SPEC §7
const RATE_LIMIT_PER_MIN = Number(process.env.CLAIMS_PER_MINUTE ?? 30);
const DATABASE_URL = process.env.DATABASE_URL;
const REPORTS_FILE =
  process.env.REPORTS_FILE ?? 'reports/verdict-reports.jsonl';

if (TRANSCRIPTION_PROVIDER === 'none') {
  server.log.warn(
    'No transcription provider configured (set WHISPER_URL or DEEPGRAM_API_KEY); /audio sessions will record WAV only',
  );
} else {
  server.log.info(
    { provider: TRANSCRIPTION_PROVIDER },
    `transcription provider: ${TRANSCRIPTION_PROVIDER}`,
  );
}

if (!ANTHROPIC_API_KEY) {
  server.log.warn(
    'ANTHROPIC_API_KEY is not set; claim classification disabled for this run',
  );
}

if (!GOOGLE_FACT_CHECK_API_KEY) {
  server.log.warn(
    'GOOGLE_FACT_CHECK_API_KEY is not set; existing-verdict lookups disabled for this run',
  );
}

// One classifier instance per process; Anthropic SDK is thread-safe and a shared
// instance keeps the prompt cache warm across sessions (5-min ephemeral TTL).
const classifier = ANTHROPIC_API_KEY
  ? new ClaudeHaikuClassifier({ apiKey: ANTHROPIC_API_KEY, model: HAIKU_MODEL })
  : null;

// Same pattern for the verdict synthesiser: shared client keeps the Sonnet
// system-prompt cache warm across sessions. Missing ANTHROPIC_API_KEY is
// already warned above in the classifier branch — no need to repeat.
const synthesiser = ANTHROPIC_API_KEY
  ? new ClaudeSonnetSynthesiser({
      apiKey: ANTHROPIC_API_KEY,
      model: SONNET_MODEL,
    })
  : null;

const factCheck = GOOGLE_FACT_CHECK_API_KEY
  ? new GoogleFactCheckClient({ apiKey: GOOGLE_FACT_CHECK_API_KEY })
  : null;

const retrievers: Retriever[] = [new GovUkRetriever(), new WikipediaRetriever()];
if (TAVILY_API_KEY) {
  retrievers.push(
    new TavilyRetriever({ apiKey: TAVILY_API_KEY, mode: 'general' }),
    new TavilyRetriever({ apiKey: TAVILY_API_KEY, mode: 'primary' }),
  );
} else {
  server.log.warn(
    'TAVILY_API_KEY is not set; retrieval will run gov.uk + Wikipedia only',
  );
}
const retrieval = new RetrievalService({
  retrievers,
  onRetrieverError: (name, err) => {
    server.log.warn({ err, retriever: name }, 'retriever failed');
  },
});
server.log.info({ retrievers: retrieval.retrieverNames }, 'retrieval service ready');

// Verdict cache. Redis if REDIS_URL is set and reachable; else in-memory.
// The dynamic import of ./cache/redis.js keeps ioredis out of the module
// graph when it isn't needed (keeps dev startup fast).
const cache: Cache = await (async (): Promise<Cache> => {
  if (!REDIS_URL) {
    server.log.info('cache: REDIS_URL not set, using in-memory cache');
    return new InMemoryCache();
  }
  try {
    const mod = await import('./cache/redis.js');
    const redis = await mod.createRedisCache({ url: REDIS_URL });
    server.log.info('cache: connected to redis');
    return redis;
  } catch (err) {
    server.log.warn(
      { err },
      'cache: redis connection failed; falling back to in-memory',
    );
    return new InMemoryCache();
  }
})();

const cacheStats = new CacheStats();

const rateLimiter = new RateLimiter(60_000, RATE_LIMIT_PER_MIN);
server.log.info(
  { perMinute: RATE_LIMIT_PER_MIN },
  'rate limiter: per-session window ready',
);

// Report store. Postgres if DATABASE_URL is set and reachable; otherwise a
// JSONL file so the Report button still has somewhere durable to land in dev.
const reportStore: ReportStore = await (async (): Promise<ReportStore> => {
  if (!DATABASE_URL) {
    server.log.info(
      { file: REPORTS_FILE },
      'reports: DATABASE_URL not set, writing to JSONL file',
    );
    return new JsonlReportStore(REPORTS_FILE);
  }
  try {
    const mod = await import('./reports/postgres.js');
    const store = await mod.createPostgresReportStore({ url: DATABASE_URL });
    server.log.info('reports: connected to postgres');
    return store;
  } catch (err) {
    server.log.warn(
      { err, file: REPORTS_FILE },
      'reports: postgres init failed; falling back to JSONL file',
    );
    return new JsonlReportStore(REPORTS_FILE);
  }
})();

// Periodic cache-ratio summary. `unref` so it doesn't block shutdown.
const statsInterval = setInterval(() => {
  const s = cacheStats.snapshot();
  if (s.total === 0) return;
  server.log.info(
    {
      hits: s.hits,
      misses: s.misses,
      total: s.total,
      ratio: Number(s.ratio.toFixed(3)),
      backend: cache.backend,
    },
    `cache stats: ${s.hits}/${s.total} hits (${Math.round(s.ratio * 100)}%)`,
  );
}, 60_000);
statsInterval.unref();

const panel = new PanelBroadcast();

server.get('/health', async () => {
  return { ok: true };
});

server.post('/reports', async (request, reply) => {
  const body = request.body as Partial<ReportRequest> | null;
  if (!body || typeof body.claimId !== 'string' || !body.verdict) {
    reply.code(400);
    return { ok: false, error: 'claimId and verdict required' } as ReportResponse;
  }
  try {
    const { reportId } = await reportStore.save({
      claimId: body.claimId,
      verdict: body.verdict,
      reason: body.reason ?? null,
      sessionId: body.sessionId ?? null,
    });
    server.log.info(
      {
        reportId,
        claimId: body.claimId,
        label: body.verdict.verdict,
        backend: reportStore.backend,
      },
      'verdict reported',
    );
    return { ok: true, reportId } as ReportResponse;
  } catch (err) {
    server.log.error({ err }, 'report save failed');
    reply.code(500);
    return { ok: false, error: 'report save failed' } as ReportResponse;
  }
});

server.get('/events', { websocket: true }, (socket: WebSocket) => {
  panel.add(socket);
  server.log.info({ panelClients: panel.size }, 'panel client connected');

  socket.on('message', (raw) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(raw));
    } catch {
      // Ignore non-JSON frames silently; the panel only sends JSON.
      return;
    }
    const msg = parseControlMessage(parsed);
    if (!msg) {
      server.log.warn({ raw: parsed }, 'unknown panel control message');
      return;
    }
    const result = applyControlMessage(msg);
    if (result.ok) {
      server.log.info(
        { changed: result.changed, settings: { ...backendSettings } },
        `settings updated: ${result.changed}`,
      );
    } else {
      server.log.warn(
        { msg, error: result.error },
        'rejected panel control message',
      );
    }
  });

  socket.on('close', () => {
    server.log.info({ panelClients: panel.size }, 'panel client disconnected');
  });
});

server.get('/audio', { websocket: true }, async (socket) => {
  const sessionId = randomUUID();
  const filePath = join(RECORDINGS_DIR, `${Date.now()}-${sessionId}.wav`);
  const writer = await WavFileWriter.open(filePath);
  server.log.info({ sessionId, filePath }, 'audio session opened');

  panel.broadcast({
    type: 'session_start',
    sessionId,
    at: Date.now(),
  });

  const speakerRoster = new SpeakerRoster();
  // Per-session rolling window of prior finalised sentences. Haiku + Sonnet
  // both read from the same snapshot so pronoun/ellipsis resolution stays
  // consistent across the classify + synthesise hops.
  const transcriptWindow = new TranscriptWindow();
  // Per-session ledger of prior claims+verdicts. Layer B: Sonnet reads the
  // top-K related priors before ruling on a new claim so verdicts stay
  // coherent across the session.
  const claimRegistry = new ClaimRegistry();
  // Per-session topic tracker. Layer C: Haiku infers a one-sentence summary
  // every N new claims (cooldown-gated), used by classifier + synthesiser
  // for disambiguation only.
  const topicTracker = new TopicTracker();

  const detector = classifier
    ? new ClaimDetector({
        sessionId,
        classifier,
        checkWorthinessThreshold: () =>
          backendSettings.checkWorthinessThreshold,
        transcriptWindow,
        topicTracker,
        onClaim: (claim) => {
          server.log.info(
            {
              sessionId,
              claimId: claim.id,
              speaker: claim.speaker,
              claimType: claim.claimType,
              checkWorthiness: claim.checkWorthiness,
              normalisedClaim: claim.normalisedClaim,
            },
            `CLAIM DETECTED: ${claim.normalisedClaim}`,
          );
          panel.broadcast({
            type: 'claim',
            sessionId,
            claim,
            at: Date.now(),
          });

          void runFactCheckThenRetrieval(
            claim,
            sessionId,
            transcriptWindow,
            claimRegistry,
            topicTracker,
          );
        },
        onError: (err) => {
          server.log.error({ err, sessionId }, 'claim detector error');
        },
      })
    : null;

  const transcription = createTranscriptionClient({
    provider: TRANSCRIPTION_PROVIDER,
    deepgramApiKey: DEEPGRAM_API_KEY,
    deepgramModel: DEEPGRAM_MODEL,
    whisperUrl: WHISPER_URL,
    whisperFlushMs: WHISPER_FLUSH_MS,
    handlers: {
      onTranscript: ({ isFinal, diarised, transcript, speechFinal, words }) => {
        server.log.info(
          {
            sessionId,
            isFinal,
            speechFinal,
            provider: TRANSCRIPTION_PROVIDER,
            speakers: diarised,
          },
          `[${TRANSCRIPTION_PROVIDER}] ${isFinal ? 'final' : 'interim'}: ${diarised || transcript}`,
        );
        const now = Date.now();
        panel.broadcast({
          type: 'transcript',
          sessionId,
          isFinal,
          speaker: dominantSpeaker(words),
          text: transcript,
          at: now,
        });
        if (speakerRoster.observe(words)) {
          const speakers = speakerRoster.snapshot();
          server.log.info(
            { sessionId, speakers, count: speakers.length },
            `speakers seen: ${speakers.join(', ')}`,
          );
          panel.broadcast({
            type: 'speaker_map',
            sessionId,
            speakers,
            at: now,
          });
        }
        if (isFinal && detector) {
          detector.ingestFinal(transcript, words, now);
        }
      },
      onError: (err) => {
        server.log.error(
          { err, sessionId, provider: TRANSCRIPTION_PROVIDER },
          'transcription error',
        );
      },
      onClose: () => {
        server.log.info(
          { sessionId, provider: TRANSCRIPTION_PROVIDER },
          'transcription stream closed',
        );
      },
    },
  });

  if (transcription) {
    try {
      await transcription.connect();
      server.log.info(
        { sessionId, provider: TRANSCRIPTION_PROVIDER },
        'transcription connected',
      );
    } catch (err) {
      server.log.warn(
        { err, sessionId, provider: TRANSCRIPTION_PROVIDER },
        'transcription connect failed; continuing with WAV only',
      );
    }
  }

  let chunks = 0;
  let finalised = false;

  const finalise = async (reason: string): Promise<void> => {
    if (finalised) return;
    finalised = true;
    try {
      await Promise.all([
        writer.close(),
        transcription?.close(),
        detector?.close(),
      ]);
      server.log.info(
        { sessionId, filePath, chunks, bytes: writer.bytes, reason },
        'audio session closed',
      );
    } catch (err) {
      server.log.error({ err, sessionId }, 'failed to close session cleanly');
    } finally {
      rateLimiter.clear(sessionId);
      panel.broadcast({
        type: 'session_end',
        sessionId,
        reason,
        at: Date.now(),
      });
    }
  };

  socket.on('message', (data: RawData, isBinary: boolean) => {
    if (!isBinary) return;
    const buf = toBuffer(data);
    if (!buf) return;
    chunks++;
    writer.write(buf).catch((err: unknown) => {
      server.log.error({ err, sessionId }, 'wav write failed');
    });
    transcription?.send(buf);
  });

  socket.on('close', () => {
    void finalise('client_close');
  });

  socket.on('error', (err: Error) => {
    server.log.error({ err, sessionId }, 'socket error');
    void finalise('socket_error');
  });
});

const port = Number(process.env.PORT ?? 3000);
// Loopback by default. Opting into non-loopback exposure (HOST=0.0.0.0) is
// explicit so /events doesn't accidentally broadcast live transcripts on
// the LAN — see /security-review Vuln 1.
const host = process.env.HOST ?? '127.0.0.1';

server.listen({ port, host }).catch((err: unknown) => {
  server.log.error(err);
  process.exit(1);
});

// Release Redis (if connected) on shutdown so `npm run dev` stops cleanly
// under SIGINT. Best-effort — the process is on its way out either way.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, () => {
    void cache.close?.();
    void reportStore.close?.();
  });
}

async function runFactCheckThenRetrieval(
  claim: Claim,
  sessionId: string,
  transcriptWindow?: TranscriptWindow,
  claimRegistry?: ClaimRegistry,
  topicTracker?: TopicTracker,
): Promise<void> {
  // 1. Rate limiter — drop if this session is already at cap for the current
  // minute. Belongs before the cache check so a single pathological clip
  // can't drain any warmed-up cache entries either.
  if (!rateLimiter.allow(sessionId)) {
    const current = rateLimiter.current(sessionId);
    server.log.warn(
      {
        sessionId,
        claimId: claim.id,
        perMinute: rateLimiter.maxPerMinute,
        current,
      },
      'rate limit hit; dropping claim from fact-check/retrieval',
    );
    panel.broadcast({
      type: 'rate_limit',
      sessionId,
      perMinute: rateLimiter.maxPerMinute,
      current,
      claimId: claim.id,
      at: Date.now(),
    });
    return;
  }

  // 2. Cache check — if we've synthesised a verdict for this claim under the
  // current preferred-sources mode within the last 24 h, short-circuit.
  const cacheKey = claimCacheKey(claim, backendSettings.preferredSources);
  try {
    const cached = await cache.get(cacheKey);
    if (cached) {
      cacheStats.recordHit();
      const s = cacheStats.snapshot();
      server.log.info(
        {
          sessionId,
          claimId: claim.id,
          verdict: cached.verdict.verdict,
          synthesisedBy: cached.synthesisedBy,
          ageMs: Date.now() - cached.cachedAt,
          hits: s.hits,
          misses: s.misses,
          ratio: Number(s.ratio.toFixed(3)),
        },
        `CACHE HIT [${cached.verdict.verdict}] ratio=${Math.round(s.ratio * 100)}%`,
      );
      logVerdict(
        claim,
        cached.verdict,
        sessionId,
        cached.synthesisedBy,
        undefined,
        0,
        true,
        claimRegistry,
      );
      return;
    }
  } catch (err) {
    server.log.warn({ err, cacheKey }, 'cache read failed; proceeding to lookup');
  }
  cacheStats.recordMiss();

  let hadExistingVerdict = false;
  if (factCheck) {
    const started = Date.now();
    try {
      const hit = await factCheck.lookup(claim);
      const elapsedMs = Date.now() - started;
      if (hit) {
        hadExistingVerdict = true;
        for (const review of hit.reviews) {
          server.log.info(
            {
              sessionId,
              claimId: claim.id,
              verdict: review.normalisedVerdict,
              publisher: review.publisher,
              publisherSite: review.publisherSite,
              url: review.url,
              rating: review.textualRating,
              matchedClaim: hit.matchedClaim,
              elapsedMs,
            },
            `EXISTING VERDICT [${review.normalisedVerdict}] ${review.publisher}: "${review.textualRating}" — ${review.url}`,
          );
        }
        const verdict = verdictFromFactCheck(claim, hit);
        logVerdict(
          claim,
          verdict,
          sessionId,
          'factcheck',
          undefined,
          undefined,
          false,
          claimRegistry,
        );
      } else {
        server.log.debug(
          { sessionId, claimId: claim.id, elapsedMs },
          'fact-check: no existing review',
        );
      }
    } catch (err) {
      server.log.warn(
        { err, sessionId, claimId: claim.id },
        'fact-check lookup failed; proceeding to retrieval',
      );
    }
  }

  if (hadExistingVerdict) return;

  const query = claim.normalisedClaim || claim.rawSentence;
  const retrievalStarted = Date.now();
  let passages: Passage[] = [];
  try {
    passages = await retrieval.retrieve(query);
    const elapsedMs = Date.now() - retrievalStarted;
    if (passages.length === 0) {
      server.log.info(
        { sessionId, claimId: claim.id, elapsedMs },
        'retrieval: no passages found',
      );
    } else {
      server.log.info(
        {
          sessionId,
          claimId: claim.id,
          elapsedMs,
          count: passages.length,
          tiers: passages.map((p) => p.tier),
        },
        `retrieval: ${passages.length} passages for claim ${claim.id}`,
      );
      for (const p of passages) {
        server.log.info(
          {
            sessionId,
            claimId: claim.id,
            tier: p.tier,
            publisher: p.publisher,
            url: p.url,
            score: p.score,
            retriever: p.retriever,
            snippet: p.snippet,
          },
          `PASSAGE [${p.tier}] ${p.publisher}: ${p.snippet.slice(0, 160)}`,
        );
      }
    }
  } catch (err) {
    server.log.warn({ err, sessionId, claimId: claim.id }, 'retrieval failed');
    return;
  }

  if (!synthesiser) return;

  const tiers = allowedTiers(backendSettings.preferredSources);
  const filteredPassages =
    backendSettings.preferredSources === 'all'
      ? passages
      : passages.filter((p) => tiers.has(p.tier));
  if (filteredPassages.length !== passages.length) {
    server.log.info(
      {
        sessionId,
        claimId: claim.id,
        kept: filteredPassages.length,
        dropped: passages.length - filteredPassages.length,
        mode: backendSettings.preferredSources,
      },
      'retrieval: filtered passages by preferred-sources setting',
    );
  }

  const synthStarted = Date.now();
  try {
    const context = transcriptWindow?.snapshot() ?? '';
    const topic = topicTracker?.current() ?? null;
    const relatedPriors = claimRegistry?.findRelated(claim) ?? [];
    const synthOpts: Parameters<typeof synthesiser.synthesise>[2] = {};
    if (context) synthOpts.context = context;
    if (topic) synthOpts.topic = topic;
    if (relatedPriors.length > 0) synthOpts.relatedPriors = relatedPriors;
    const { verdict, usage } = await synthesiser.synthesise(
      claim,
      filteredPassages,
      synthOpts,
    );
    const elapsedMs = Date.now() - synthStarted;
    logVerdict(
      claim,
      verdict,
      sessionId,
      'sonnet',
      usage,
      elapsedMs,
      false,
      claimRegistry,
    );
  } catch (err) {
    server.log.warn(
      { err, sessionId, claimId: claim.id },
      'verdict synthesis failed',
    );
  }
}

function logVerdict(
  claim: Claim,
  verdict: Verdict,
  sessionId: string,
  source: 'factcheck' | 'sonnet',
  usage?: SynthesiserUsage,
  elapsedMs?: number,
  fromCache: boolean = false,
  claimRegistry?: ClaimRegistry,
): void {
  server.log.info(
    {
      sessionId,
      claimId: verdict.claimId,
      verdict: verdict.verdict,
      confidence: verdict.confidence,
      sourceCount: verdict.sources.length,
      sourceTiers: verdict.sources.map((s) => s.tier),
      synthesisedBy: source,
      fromCache,
      usage,
      elapsedMs,
    },
    `VERDICT [${verdict.verdict}] (conf ${verdict.confidence}, ${verdict.sources.length} sources, ${source}${fromCache ? ', cached' : ''}) ${verdict.oneLineJustification}`,
  );
  panel.broadcast({
    type: 'verdict',
    sessionId,
    verdict,
    synthesisedBy: source,
    at: Date.now(),
  });

  // Cache the verdict for future replays of the same claim under the same
  // preferred-sources mode. Skip when we just read from cache (avoid a
  // pointless write of something we already stored) and when the verdict
  // has zero sources (retrieval was empty — a retry next time has a chance
  // of finding evidence).
  if (!fromCache && verdict.sources.length > 0) {
    const key = claimCacheKey(claim, backendSettings.preferredSources);
    void cache
      .set(key, { verdict, synthesisedBy: source, cachedAt: Date.now() }, CACHE_TTL_SECONDS)
      .catch((err: unknown) => {
        server.log.warn({ err, key }, 'cache write failed');
      });
  }

  // Layer B: keep every verdict in the session registry so future claims
  // can reference it. Cache hits are registered too — a replayed claim is
  // still a prior the current synthesis should consider.
  claimRegistry?.add({
    claim,
    verdict,
    synthesisedBy: source,
    at: Date.now(),
  });
}

function toBuffer(data: RawData): Buffer | null {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (Array.isArray(data)) return Buffer.concat(data);
  return null;
}

const _placeholder: Claim | null = null;
void _placeholder;
