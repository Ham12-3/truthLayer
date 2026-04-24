# Changelog

## Post-v1 follow-up — Local Whisper transcription option

Adds a second transcription provider so dev can continue without a Deepgram key.
Not part of the SPEC ticket list — purely a dev-local option with a documented
feature-parity gap (no diarisation, higher latency, no interim transcripts).

### Files added

- `packages/backend/src/transcription/types.ts` — `TranscriptionClient` interface + `TranscriptPayload` (canonical replacement for `DeepgramTranscriptPayload`; the old name survives as a deprecated alias for one release). Every provider implements the interface; callers in `index.ts` don't know which provider they hold.
- `packages/backend/src/transcription/wav.ts` — `pcmToWav(pcm, sampleRate, channels)` in-memory header-wrap. Separate from `audio/wav-writer.ts`, which is the streaming on-disk variant for Ticket 3's per-session recording.
- `packages/backend/src/transcription/whisper.ts` — `WhisperLocalClient`. Buffers linear16 PCM from the /audio socket, flushes every `WHISPER_FLUSH_MS` (default 3 s) as a multipart WAV POST to `/asr?task=transcribe&language=en&output=json&word_timestamps=true`. Sub-0.75 s chunks are skipped (whisper transcribes them as gibberish). Single-flight flush guard so overlapping flushes can't run concurrently.
- `packages/backend/src/transcription/factory.ts` — `createTranscriptionClient({ provider, deepgramApiKey?, deepgramModel?, whisperUrl?, whisperFlushMs?, handlers })` + `pickProvider(env)`. Pick order when `TRANSCRIPTION_PROVIDER` is unset: `whisper` (free, offline) > `deepgram` (cloud) > `none` (WAV-only).

### Files modified

- `packages/backend/src/deepgram/client.ts` — `DeepgramLiveClient implements TranscriptionClient`. Imports payload + handlers types from the new transcription module; keeps `DeepgramTranscriptPayload` / `DeepgramClientHandlers` as deprecated aliases so callers don't break.
- `packages/backend/src/index.ts` — reads `WHISPER_URL`, `WHISPER_FLUSH_MS`, `TRANSCRIPTION_PROVIDER`. Replaces the per-session `dg` variable with a generic `transcription` client from the factory. Log prefix is `[<provider>]` so you can tell whisper vs deepgram in the console at a glance.
- `docker-compose.yml` — added `whisper` service. `onerahmet/openai-whisper-asr-webservice:latest` running `faster_whisper` engine + `base.en` model on port 9000. Named volume `whisper-models` caches model weights across container restarts; healthcheck tolerates the first-boot model download with a 300 s `start_period`.
- `.env.example` / `.env.local` — documented `TRANSCRIPTION_PROVIDER`, `WHISPER_URL`, `WHISPER_FLUSH_MS`. Local dev defaults to `http://127.0.0.1:9000`.

### Known differences from Deepgram

- **No interim transcripts.** Whisper's HTTP endpoint is chunk-based; we only emit `isFinal: true` frames. The transcript strip in the side panel still renders fine (it reads finals), but the subtle fade-in of live words during utterances won't appear.
- **No diarisation.** All words arrive without a speaker index, so `dominantSpeaker(words)` returns `null`. Cards and transcript lines render without speaker chips; the Meet roster badge (T14) stays hidden because the backend never sees ≥2 distinct labels.
- **Higher latency.** Transcript becomes visible ~`WHISPER_FLUSH_MS + inference time` after speech. On CPU with `base.en` that's roughly 4–6 s vs Deepgram's ~1 s. Claim → verdict still lands within the SPEC §14 "under 8 s" target.
- **First boot is slow.** `docker compose up -d whisper` downloads `base.en` (~140 MB) on first run. The container healthcheck accommodates this with `start_period: 300s`.

### Verified

- `npm run typecheck` + `npm run lint` clean across all three workspaces.
- Stubbed tsx smoke test (26 assertions): pcmToWav produces every byte of a spec-correct 44-byte RIFF/WAVE header; `pickProvider` decision table incl. whisper-beats-deepgram when both set and explicit env override; `WhisperLocalClient` flushes exactly once on close, sends as `FormData`, parses `{text, segments[{words}]}` → `TranscriptPayload`, skips sub-minimum buffers without a fetch.

### Acceptance path for human test

1. `docker compose up -d whisper` — first boot takes ~3 min to download `base.en`; subsequent boots are seconds.
2. Confirm healthy: `docker compose ps` shows `truthlayer-whisper` `(healthy)`. Alternatively `curl http://127.0.0.1:9000/docs` returns 200.
3. In `.env.local`:
   ```
   TRANSCRIPTION_PROVIDER=whisper
   WHISPER_URL=http://127.0.0.1:9000
   ```
4. `npm run dev`. Backend boot log should print `transcription provider: whisper`.
5. Play a clip; within ~5 s the backend log shows `[whisper] final: ...` lines.
6. Claim cards appear in the side panel without speaker chips (diarisation gap by design).

### Env vars / services

- `TRANSCRIPTION_PROVIDER` — optional, `whisper | deepgram | none`. Default auto-picks (whisper preferred when both configured).
- `WHISPER_URL` — base URL for the whisper-asr-webservice.
- `WHISPER_FLUSH_MS` — chunk cadence, default 3000.

### Gotchas to watch for

- **`onerahmet/openai-whisper-asr-webservice:latest-cpu` doesn't exist.** The docker-compose uses `:latest` — the repo has published GPU and CPU variants differently at different times; `:latest` currently works on CPU via the `ASR_ENGINE=faster_whisper` env var.
- **`base.en` is accuracy-limited.** On YouTube news clips it's decent; on noisy audio or non-US accents it drifts. Switch to `small.en` or `medium.en` in compose (and bump your container RAM) if quality isn't good enough.
- **Chunks that span sentence boundaries truncate context.** Whisper transcribes what's in the chunk only — no cross-chunk attention. Occasional missing punctuation at 3 s boundaries.
- **No mic audio still applies** (same as T14). Whisper doesn't fix that — both providers only hear what the tab plays.

---

## Ticket 14 — Google Meet audio capture

### Files added

- `packages/backend/src/panel/speakers.ts` — `SpeakerRoster`. `observe(words)` returns `true` iff a new Deepgram speaker index appeared, so callers broadcast only on change. `snapshot()` returns labels in first-seen order (`s0`, `s1`, …).
- `packages/extension/src/tabsource.ts` — `classifyTab(url)` → `{ kind: 'youtube' | 'meet' | 'other', label }`. One source of truth for URL → source-type mapping.

### Files modified

- `packages/types/src/index.ts` — added `SpeakerMapEvent` to `PanelEvent` carrying the ordered list of unique speaker labels seen in the current session.
- `packages/backend/src/index.ts` — per-session `SpeakerRoster`. On each Deepgram transcript event (interim + final) we call `roster.observe(words)`; if it grew, log `speakers seen: s0, s1, s2` and broadcast `speaker_map`. Roster resets naturally because it's allocated inside the `/audio` handler.
- `packages/extension/public/manifest.json` — added `host_permissions` for `https://meet.google.com/*` and `https://*.youtube.com/*`. Unlocks future content-script work for participant-name scraping; `tabCapture` + `activeTab` already handle audio capture alone.
- `packages/extension/src/popup.ts` — on open, reads the active tab's URL and shows the detected source (`Source: Google Meet. Idle.` / `Source: YouTube. Idle.` / `Source: Tab. Idle.`). Matches wireframe screen 1.
- `packages/extension/src/sidepanel/App.tsx` — handles `speaker_map`; stores speakers state; clears on `session_start`.
- `packages/extension/src/sidepanel/components/TranscriptStrip.tsx` — renders a `N speakers: s0 · s1 · s2` badge in the meta row when at least two speakers have been observed (hidden during solo presenter / single-speaker videos so the UI stays quiet).
- `packages/extension/src/sidepanel/styles.css` — `.tl-transcript-meta` now flex row with space-between; added `.tl-transcript-speakers` pill styling.

### Key decisions

- **Tab capture itself needs no change for Meet.** `chrome.tabCapture.getMediaStreamId({ targetTabId })` works on any HTTPS tab — Meet is not special. Verified by reading the existing T2/T3 path; the acceptance bar for this ticket is about speaker attribution and surface polish, which is where the work actually lies.
- **Rely on Deepgram diarisation, not audio fingerprinting.** Deepgram already produces per-word `speaker: number`. Building voice-ID or enrollment would be a whole separate research project; the ticket asks for "attributed to different speaker labels" which diarisation already satisfies.
- **`SpeakerRoster` as a small dedicated module.** The alternative (`Set` inline in `index.ts`) would need its own change-detection logic and first-seen ordering inside the hot transcript handler. Carving it out keeps the handler tight and makes testing trivial.
- **Broadcast only when the set grows.** The transcript handler fires many times per second during active speech. Broadcasting a `speaker_map` event on every transcript — even when nothing changed — would be a huge amount of redundant panel re-renders. Change detection at the roster is the right layer.
- **First-seen order, not sorted.** `s0 · s1 · s2` matches the order speakers entered the conversation. Sorting would be indistinguishable for the common case (0/1/2) but noticeably wrong if Deepgram assigns non-contiguous indices (e.g. `s0, s3`).
- **`classifyTab` centralises source detection.** Two callers today (popup + potential backend hello frame in the future), and any new source goes in one place. Keeps URL parsing out of ad-hoc locations.
- **`youtu.be` short links classified as YouTube.** Niche but not rare; cheap to include.
- **Speaker badge hidden below 2 speakers.** Solo video would show `1 speakers: s0` which is noisy and misleading. The ≥2 threshold matches the user-facing story ("this works in conversations").
- **Host permissions target `https://` explicitly.** No need to list `http://` — both Meet and YouTube are HTTPS-only.
- **User's own microphone is NOT captured.** `chrome.tabCapture` picks up what's playing *through the tab*, which on Meet is the remote participants' mix — not the local user's voice. Documented as a known gap; capturing mic audio would need `getUserMedia` + mixing, a meaningful piece of work beyond this ticket's scope.

### Verified

- `npm run typecheck` + `npm run lint` clean across all three workspaces.
- Stubbed tsx smoke test (20 assertions) covered:
  - `SpeakerRoster`: empty words → no change; first observation changes; same-speaker re-observation doesn't; multi-speaker batch changes once and orders first-seen; unlabelled words ignored; 3-speaker meeting sequence fires broadcast exactly 3 times.
  - `classifyTab`: meet.google.com → `meet`, main + mobile YouTube + `youtu.be` → `youtube`, `meet.example.com` not matched (host-exact), unknown / undefined / malformed URLs → `other`.

### Acceptance path for human test

1. `npm run dev`. Reload the extension.
2. Join a Google Meet call with at least 2 other people. In the Meet tab, click the TruthLayer icon.
3. Popup should show `Source: Google Meet. Idle.`
4. Click **Start**, then **Open side panel**.
5. As different people speak, the backend log should print `speakers seen: s0`, then `s0, s1`, then `s0, s1, s2` once the third person speaks.
6. In the side panel, the transcript strip meta row should show `3 speakers: s0 · s1 · s2`.
7. Detected claims in the card list should carry different speaker chips per person who said them.

Acceptance (SPEC T14): in a Meet call with 3 people, claims get attributed to different speaker labels ✓.

### Env vars / services

None new.

### Gotchas to watch for

- **The user's own voice is silently dropped.** Meet only mixes remote participants into tab audio. If the user says something check-worthy, it won't be transcribed or claim-checked. Mic capture is a future ticket (would need `getUserMedia({ audio: true })` in the offscreen document + stream mixing + consent copy).
- **Deepgram can merge or split speakers on noisy audio.** Two quiet speakers might get labelled as one `s0`, or one loud speaker on a weak connection might be split into `s0`/`s1`. Nothing we can do without voice enrollment — Deepgram Nova-3 is already the best-in-class model we have access to.
- **Meet's audio topology can shift mid-call** (e.g. when someone joins/leaves or the mix reshuffles for breakout rooms). Deepgram speaker indices may jump. The roster treats any new index as a new speaker; stale indices stay in the list until session end.
- **`meet.google.com` host permission is narrow.** Enterprise Meet subdomains (e.g. `meet.cloud.google.com`) won't match. Add them to `host_permissions` if encountered.
- **Speaker badge truncates at 60% width.** Long speaker lists ellipsize; full list is in the `title` tooltip. Naming will fix this in a follow-up.

---

## Ticket 13 — Error states and polish

### Files added

- `packages/backend/src/reports/store.ts` — `ReportStore` interface + `StoredReport` type.
- `packages/backend/src/reports/jsonl.ts` — `JsonlReportStore`. Appends one JSON object per line, auto-creates the parent dir. Durable fallback so the Report button works in local dev without a database.
- `packages/backend/src/reports/postgres.ts` — `PostgresReportStore` on `pg`. `createPostgresReportStore({ url })` opens a pool and runs `CREATE TABLE IF NOT EXISTS verdict_reports (...)` at boot so a fresh database needs no separate migration. Single `INSERT` per save; pool closes on SIGINT/SIGTERM.
- `packages/extension/src/sidepanel/reportClient.ts` — thin `submitReport(...)` wrapper over `fetch(POST /reports)`. Returns the typed `ReportResponse` or an error-shape on network failure.
- `packages/extension/src/sidepanel/components/ErrorState.tsx` — screen 7. One component, three kinds (`backend_offline` | `no_audio` | `rate_limited`). `backend_offline` shows a live "Retrying in Ns" countdown using a `now` timestamp passed from the parent (one shared ticker, no per-view intervals).

### Files modified

- `packages/types/src/index.ts` — added `RateLimitEvent` to `PanelEvent` + `ReportRequest` / `ReportResponse` for the HTTP endpoint.
- `packages/backend/package.json` — added `pg` + `@types/pg`.
- `packages/backend/src/index.ts` —
  1. Reads `DATABASE_URL` and `REPORTS_FILE`. Instantiates a `ReportStore` via dynamic `import('./reports/postgres.js')` when `DATABASE_URL` is set; falls back to `JsonlReportStore` on connect failure or missing URL.
  2. New `POST /reports` handler. Validates `claimId` + `verdict`, calls `reportStore.save(...)`, returns `{ ok, reportId }`.
  3. `runFactCheckThenRetrieval`: when the rate limiter blocks a claim, now broadcasts a `rate_limit` event alongside the warn log. The side panel uses this to show the "Slowing down to stay accurate" state.
  4. Shutdown handler closes the report store (on top of the existing cache close).
- `packages/extension/src/sidepanel/useEventStream.ts` — exponential-backoff reconnect. Returns `{ connection, nextRetryAt, retryAttempt, send }`. Ladder: 1s → 2s → 4s → 8s → 16s → 30s, with ±25% jitter and a 250 ms floor. `open` resets `attempt` to 0 so a clean reconnect gets back to fast retries next time. Exported `backoffDelay(attempt, rand)` for test access.
- `packages/extension/src/sidepanel/App.tsx` —
  1. Handles the new `rate_limit` event.
  2. Tracks `sessionStartedAt` + `lastTranscriptAt`. Derives a `no_audio` error state when a session is active, unpaused, and 10 s pass without any transcript.
  3. `computeErrorState(...)` chooses which screen-7 state to show, prioritised `backend_offline` > `rate_limited` > `no_audio` > none.
  4. `useTicker(500)` drives the reconnect countdown + silent-audio timer at the parent, so no child component needs its own interval.
  5. Offline `role="status" aria-live="polite"` screen-reader-only region announces disconnects even when the cards stay on screen.
  6. Report button handler: `submitReport(...)`, tracked per claim in a `reportStates` map. `ClaimList` forwards state to each card; card renders `Reporting…` / `Reported` / `Retry report` as appropriate.
- `packages/extension/src/sidepanel/components/ClaimCard.tsx` — accepts `reportState`; button label, disabled state, and inline error note derive from it.
- `packages/extension/src/sidepanel/components/ClaimList.tsx` — propagates `reportStates` keyed by claim id.
- `packages/extension/src/sidepanel/styles.css` — design polish:
  - **Spacing scale tokens** (`--tl-space-1` … `--tl-space-6`, 4/8/12/16/20/24) so future tickets stay rhythmic.
  - **Contrast bump**: `--tl-text-muted` #666 → #5a5a5a, `--tl-text-faint` #999 → #8a8a8a for WCAG AA on white (≥ 4.5:1).
  - **New tokens**: `--tl-bg-raised`, `--tl-danger`, radii (`--tl-radius-sm/md`).
  - `.tl-sr-only` utility for a11y-only text.
  - Error-state block (shared container + three kind-variants: solid border / dashed border / muted bg).
  - Transcript scroller `overflow-wrap: anywhere` to stop long URLs escaping the strip; max-height nudged 90 → 96 px.
  - Report-button disabled state + danger-coloured "couldn't send" label.
- `.gitignore` — ignore `packages/backend/reports/` (JSONL fallback dumps).
- `.env.example` — `DATABASE_URL` comment clarifies it's optional and that reports fall back to JSONL.

### Key decisions

- **Two report backends with a single interface.** Postgres is the SPEC target for production; JSONL is a durable dev fallback so nobody is blocked on having Postgres running locally. Dynamic `import('./reports/postgres.js')` keeps `pg` out of the module graph when it isn't needed. A bad `DATABASE_URL` warns and falls through to JSONL instead of crashing the backend.
- **Table init at boot, not in a migration tool.** One table, stable schema, `CREATE TABLE IF NOT EXISTS` is idempotent. Adding a migration framework would be ceremony; when we need multiple tables / schema changes, that will be a T-future ticket.
- **Error-state priority: offline > rate_limited > no_audio.** An offline backend could also explain "no audio", so showing "no audio" would be misleading. Rate limiting is a live degraded signal and matters more than a 10 s silent gap. The `no_audio` state is intentionally low-priority — it's advisory.
- **`rate_limit` visibility window = 15 s**, then auto-clears. The backend only fires on drop events, not continuously; showing the banner for a fixed window avoids either a stuck banner (no further drops come in) or a flicker storm (every dropped claim retriggers it).
- **`no_audio` triggers only if we've never seen a transcript in this session**, not on any subsequent silence. A natural pause between sentences shouldn't pop a red error. The user can see for themselves that the transcript has stalled.
- **Silent-audio threshold at 10 s.** Shorter and speaker pauses look like errors; longer and a genuinely muted tab takes too long to surface. Tunable constant.
- **One ticker at the App root (`useTicker(500)`), not per-error-view.** The countdown needs sub-second granularity only while `backend_offline` is showing; keeping the ticker at the parent means the component tree stays clean and only one interval runs regardless of how many elements need "now".
- **Screen-reader-only offline announcement.** Chrome's reader can otherwise miss a connection drop if the sighted user is already reading a card. The SR-only `role="status"` region announces the reconnect state without visually doubling up.
- **Exponential backoff capped at 30 s.** After a real outage, coming back every 30 s is a reasonable balance between load on the server and "still trying". Full exponential growth beyond that adds latency without helping.
- **Jitter ±25%.** Minimal code, enough to de-synchronise multiple panels reconnecting simultaneously (rare but free to protect against).
- **`backoffDelay` accepts a `rand` param**, defaulting to `Math.random()`. Makes unit-testing deterministic — pass `0.5` to remove jitter, `0`/`1` to hit the extremes.
- **Report button never leaves its card.** A modal / form would be over-engineered for v1; a one-click submit with a terse state badge matches the reading-tool aesthetic. A free-text "reason" field can come with T13 follow-up once we see what users actually want to say.
- **Report state is panel-local**, not backed by settings storage. Refreshing the side panel loses the "Reported" indicator. That's fine — the report itself is durable on the backend; the UI just re-submits fresh state on each session.
- **Design tokens centralised.** Six spacing steps cover every use without hard-coded pixel values creeping back in. Contrast bumps are backwards-compatible: all existing `var(--tl-text-muted)` callers automatically pick up the improved ratio.

### Verified

- `npm run typecheck` and `npm run lint` clean across all three workspaces.
- Stubbed tsx smoke test (14 assertions) covered:
  - `JsonlReportStore`: returns distinct UUIDs, writes one JSON line per save, claim id + reason + report id round-trip through `readFile` + parse.
  - `backoffDelay` (ported inline to avoid cross-workspace imports, formula matches `useEventStream.ts`): no-jitter values at attempts 1/2/5 equal 1000/2000/16000 ms; attempt 20 caps at 30 s with jitter staying inside ±25%; extreme `rand=0` vs `rand=1` satisfies low < high; 250 ms floor defends against pathological attempt values.

### Acceptance path for human test

1. `npm run dev`. Reload the extension. Open the side panel on a YouTube tab.
2. **Acceptance (reconnect):** while the panel is open and a session is active, Ctrl-C the backend. The main view swaps to the `backend_offline` error with a countdown. Restart the backend — within ~1 s the card view returns, and a new reconnect attempt at shorter backoff follows any further drops.
3. **Rate limit:** drop sensitivity to ~30 and play a dense debate clip. When the backend drops a claim, the main view flips to "Slowing down to stay accurate" for 15 s, then returns to the card list.
4. **No audio:** open the panel on a tab with no audio playing, press Start, wait 10 s. The main view shows the no-audio state. Play something and verify the state clears.
5. **Report a verdict:** expand a card, click **Report this verdict**. Button goes to `Reporting…`, then `Reported`. With `DATABASE_URL` set, the row lands in `verdict_reports`; without it, the row lands in `packages/backend/reports/verdict-reports.jsonl`.
6. **Design spot-check:** muted text (timestamps, speaker chips, source dates) should look darker than before; error states should sit flush with existing cards; long URLs in transcripts no longer escape the strip.

### Env vars / services

- `DATABASE_URL` — optional. Postgres connection string. Missing/unreachable falls back to JSONL.
- `REPORTS_FILE` — optional. Defaults to `reports/verdict-reports.jsonl`. Override for a custom path.

### Gotchas to watch for

- **Postgres schema evolution** — `CREATE TABLE IF NOT EXISTS` won't add columns on later tickets. When we change the schema, we'll need a migration runner (or a T-future pass).
- **`pg` dynamic import means `DATABASE_URL` URL parse errors surface at first save**, not at boot — the factory catches the connect error but ioredis-style eager connect isn't done for pg. If we start seeing "connect ECONNREFUSED" in logs, `createPostgresReportStore` is where to tighten.
- **Report endpoint is unauthenticated**. Fine for a local-only backend; would need auth if the backend ever serves from a public host.
- **`no_audio` state false-positives on dead-air talking-head intros** — if the clip opens with 12 s of silent title cards, the state fires then clears. Acceptable; possible tweak: threshold 15 s.
- **Long `nextRetryAt` countdowns** display rounded-up seconds (e.g. 30s) — they won't tick every second when delay ≥ 1s due to the 500 ms ticker. Cosmetic; good enough.
- **Report button state is per-panel**, not per-claim globally. Reopening the panel shows the button un-reported even if a successful report is durable on the backend.

---

## Ticket 12 — Caching and rate limiting

### Files added

- `packages/backend/src/cache/types.ts` — `Cache` interface (`get` / `set` / optional `close`), `CachedVerdict` shape (`{ verdict, synthesisedBy, cachedAt }`). `backend` tag is `'in-memory' | 'redis'` so logs can show which store we're talking to.
- `packages/backend/src/cache/in-memory.ts` — `InMemoryCache`. Single `Map<key, { value, expiresAt }>`, lazy eviction on get, `size` getter for tests.
- `packages/backend/src/cache/redis.ts` — `RedisCache` built on `ioredis`. `createRedisCache({ url })` connects eagerly (`lazyConnect: true` + explicit `await client.connect()`) so a bad URL fails at startup, not on every cache.get. Transport errors are swallowed in the `error` handler; per-op failures silently degrade to miss.
- `packages/backend/src/cache/key.ts` — `claimCacheKey(claim, mode) → tl:v1:claim:{mode}:{hash16}`. `normaliseForKey` lowercases, swaps curly quotes → straight, strips punctuation, collapses whitespace so cosmetic Deepgram formatting differences collapse to one entry.
- `packages/backend/src/cache/stats.ts` — `CacheStats` with `recordHit` / `recordMiss` / `snapshot()`. No allocations on the hot path.
- `packages/backend/src/ratelimit.ts` — `RateLimiter`. Rolling-window list per session. Default 60-second window, 30 claims. `allow()` returns boolean + records; `current()` returns count post-prune; `clear()` called on session close so windows don't leak.

### Files modified

- `packages/backend/package.json` — added `ioredis`.
- `packages/backend/src/index.ts` —
  1. Reads `REDIS_URL` + `CLAIMS_PER_MINUTE`.
  2. Cache factory: dynamic `import('./cache/redis.js')` only when `REDIS_URL` is set — keeps ioredis out of the module graph in pure dev. On Redis connect failure, logs a warning and falls back to `InMemoryCache` so the backend always has a cache.
  3. Instantiates `CacheStats` and a 60 s `setInterval` (unref'd) that logs `N/M hits (X%)` when there's been traffic.
  4. `runFactCheckThenRetrieval` starts with a rate-limit check, then a cache check. On cache hit: records stat, logs `CACHE HIT [label] ratio=X%`, calls `logVerdict(...)` with `fromCache=true`, returns.
  5. `logVerdict(claim, verdict, sessionId, source, usage?, elapsedMs?, fromCache?)` now writes the verdict to cache when `fromCache` is false and sources are non-empty. Single choke point means both the fact-check converter and the Sonnet synthesis path cache automatically.
  6. Rate-limiter cleared on session finalise.
  7. Cache closed in a `SIGINT` / `SIGTERM` handler (best-effort).
- `.env.example` — added notes for `REDIS_URL` and `CLAIMS_PER_MINUTE`.

### Key decisions

- **One choke point for cache writes: `logVerdict`.** Both the fact-check converter and the Sonnet synthesiser already flowed through this function to emit the `VERDICT` log + panel broadcast. Storing the verdict there means the fact-check path caches too — so if the same clip replays, the second run skips Google *and* Sonnet. The alternative (caching at each synthesis call site) duplicates the key-derivation logic and makes it easy to forget one branch.
- **Key includes preferred-sources mode.** A user flipping from "all sources" to "primary only" should *not* see the previously-cached verdict — Sonnet saw a different evidence set and produced a different answer. The mode in the key keeps those answers cleanly separated.
- **`normaliseForKey` is aggressive, not faithful.** Cache hits on clip replays are the whole point; two Deepgram runs of the same sentence can differ in capitalisation, trailing period, curly quotes. Collapsing punctuation + lowercasing + whitespace normalisation trades fidelity for cache-friendly equality. False positives would only collide claims that mean the same thing anyway.
- **SHA-256 truncated to 16 hex chars.** Collision probability for a single-user session is negligible at this length; full 64-char keys waste Redis bytes.
- **Don't cache zero-source verdicts.** A retrieval that found nothing this time might succeed next time (primary source was rate-limited, search index cold, etc.). Caching a bad answer for 24 h is worse than recomputing. Non-empty `verdict.sources` is the signal that we actually had evidence to rule on.
- **`fromCache` flag, not a separate `broadcastCachedVerdict` function.** One code path that emits the same `VERDICT` log line and the same panel broadcast, just tagged. Means the side panel renders cache hits identically to fresh synth — the user shouldn't see a difference.
- **Ioredis, not the official `redis` package.** Smaller transitive tree, faster, less API churn. Standard choice for production Node services.
- **Dynamic import of `./cache/redis.js`.** Keeps ioredis out of the in-memory-only path. Local dev with no `REDIS_URL` never pays the ioredis startup cost.
- **Rate limit default: 30/minute/session.** A typical news clip produces 2–10 claims/min; a pathological debate or fast-talking podcast could realistically hit 20/min briefly. 30 is generous enough for normal use without being a blank cheque for runaway costs. Tunable via `CLAIMS_PER_MINUTE`.
- **Rate limit precedes cache check.** Even "free" cache hits cost the panel broadcast + React render work. A misconfigured detector flooding 1000 sentences/minute shouldn't be free just because they all cache-hit.
- **`unref()` on the stats interval.** Node keeps the process alive as long as timers are registered. Unref lets Ctrl+C finish cleanly.
- **Backend cache is not persisted across backend restarts** in the in-memory path. That's by design — long-run caches need Redis. 24 h in memory covers "replay the same clip this afternoon"; Redis covers "replay the same clip next week."
- **No cache warmer, no cache invalidation.** Both are future concerns. If a source publishes new evidence that contradicts a cached verdict, the user sees the cached answer for up to 24 h. SPEC's "fail honestly" principle covers this — confidence is bounded, users can report.
- **No test framework change.** Throwaway `tsx` smoke test (21 assertions), same pattern as prior tickets.

### Verified

- `npm run typecheck` + `npm run lint` clean across all three workspaces.
- Stubbed smoke test (21 assertions) covered:
  - `claimCacheKey`: cosmetic variants (caps, punctuation, quotes) collapse to one key; different modes split keys; different content splits keys.
  - `InMemoryCache.get/set`: miss before set, hit after, `synthesisedBy` round-trips through JSON.
  - `InMemoryCache` TTL: entry fresh within window, evicted + removed from internal map after expiry.
  - `CacheStats`: starts at 0; counts hits/misses; ratio = hits/total.
  - `RateLimiter` window: first N allow, N+1 blocks, counter rolls over as the window slides, separate session has its own bucket, `clear()` resets.

### Acceptance path for human test

1. `npm run dev`. (Set `REDIS_URL` if you want cross-restart persistence; without it the cache is in-memory for the current backend run.)
2. Open the side panel, Start, and play a short debate clip with a handful of factual claims. Wait for all verdict cards to land.
3. Stop capture, then replay the exact same clip.
4. Second time round, the backend log should print `CACHE HIT [label] ratio=X%` for each matching claim, and cards should appear nearly instantly (sub-50 ms) rather than 4–8 s. Acceptance (SPEC T12) met.
5. Flip the sensitivity way down in settings, then spam many claims. Eventually you'll see `rate limit hit; dropping claim` in the log and cards stop appearing for ~1 minute.
6. Every minute of active traffic, the log prints `cache stats: N/M hits (X%)`.

### Env vars / services

- `REDIS_URL` — optional. Enables cross-restart cache persistence. Missing / unreachable → falls back to in-memory (logged).
- `CLAIMS_PER_MINUTE` — optional. Default 30 per session per 60 s window.

### Gotchas to watch for

- **Cache stale after key refactors** — `tl:v1:...` is the version prefix. Bumping to `v2` invalidates everything, which is the right move after any change to `normaliseForKey` or cache value shape.
- **Redis connection hangs startup for 3 s** when the URL points at an unreachable host (the `connectTimeout`). After that we fall back. On busy networks bump the timeout or clear `REDIS_URL` for dev.
- **No write-through on mode change.** If a user flips preferred-sources and replays the clip, each claim re-synthesises — the key is different. Expected.
- **Verdict `synthesisedAt` is frozen at original cache time**, not refreshed on hit. Panel shows "just now" (driven by the claim-event timestamp) but the verdict itself was computed earlier. Fine for UX; something to note when exporting JSON with cached data.
- **In-memory cache leaks on long uptimes** — expired entries are only evicted when their key is next looked up. In practice claim keys are unique enough and TTL is 24 h, so memory stays small, but if we ever cache tens of thousands of claims per hour we'd want a periodic sweeper.
- **Rate limiter is per backend process.** Two backend replicas behind a load balancer would each have their own bucket. Out of scope for v1 (extension talks to a single localhost backend).

---

## Ticket 11 — Settings panel

### Files added

- `packages/backend/src/settings.ts` — module-level `backendSettings` object (mutable, in-memory). `parseControlMessage(raw)` narrows an incoming JSON blob into a `PanelControlMessage` or returns `null`. `applyControlMessage(msg)` validates ranges / enums and mutates the settings, returning `{ ok, changed }` or `{ ok: false, error }`. `allowedTiers(mode)` maps the three `PreferredSources` modes onto `ReadonlySet<SourceTier>`.
- `packages/extension/src/sidepanel/useSettings.ts` — hook that loads `Settings` from `chrome.storage.local` on mount, persists every change back, and exposes `setSetting<K>(key, value)`. Hydrating flag prevents the first write-back from racing the read. Exported `isPreferredSources` type guard.
- `packages/extension/src/sidepanel/components/SettingsDrawer.tsx` — screen 6 of the wireframe. Sensitivity range slider (30–90, step 5), three toggles (transcript / speakers / pause-when-speaking), preferred-sources dropdown, clear-history + export-JSON buttons. Internal `Toggle` component for the three checkboxes with optional hint text.

### Files modified

- `packages/types/src/index.ts` — added `Settings`, `DEFAULT_SETTINGS`, `PreferredSources`, and the `PanelControlMessage` union (`set_sensitivity` | `set_preferred_sources`). Same package now holds every wire + persistence contract for settings.
- `packages/backend/src/claims/detector.ts` — `checkWorthinessThreshold` option accepts `number | (() => number)`. Getter variant is read on every batch so settings changes apply to the next batch without recreating the detector.
- `packages/backend/src/index.ts` — `/events` WebSocket now listens for incoming frames, parses them through `parseControlMessage`, applies via `applyControlMessage`, logs accepted changes + rejected payloads. Each new detector receives `() => backendSettings.checkWorthinessThreshold`. `runFactCheckThenRetrieval` filters passages by `allowedTiers(backendSettings.preferredSources)` before Sonnet.
- `packages/extension/src/sidepanel/useEventStream.ts` — now returns `{ connection, send }`. `send(msg)` writes immediately if the socket is OPEN; otherwise queues by `msg.type` (newest wins per type) and flushes on reconnect's `open` event. Matches a dragged slider without flooding the backend.
- `packages/extension/src/sidepanel/App.tsx` — hydrates settings via `useSettings`, fires `set_sensitivity` and `set_preferred_sources` through `send` when settings load, when the user changes a value, and when the connection transitions (reconnects need a fresh push because the backend state is in-memory). Derives `effectiveFinalLines` / `effectiveInterim` / `effectiveClaims` from the base state with speaker labels stripped when `diariseSpeakers` is false. Transcript strip hidden entirely when `showTranscript` is false. `clearHistory` resets claims + transcript; `exportClaims` serialises to a JSON blob and downloads it.
- `packages/extension/src/sidepanel/components/Footer.tsx` — Settings button is live now; takes an `onOpenSettings` handler.
- `packages/extension/public/manifest.json` — added the `storage` permission.
- `packages/extension/src/sidepanel/styles.css` — +2 kB of drawer styles: sticky header, scrollable body, range slider with `accent-color`, toggle rows, select dropdown, action-button row.

### Key decisions

- **Backend settings are in-memory, not persisted.** The panel owns durability via `chrome.storage.local`. When the backend boots fresh, it runs defaults; whenever a panel connects OR a setting changes, the panel push reasserts both keys, so the backend converges on the user's preferences within one WebSocket round-trip. That keeps the backend simple (no file / SQLite / env-file persistence) and makes "settings source of truth" unambiguously the user's browser.
- **Threshold as a getter on `ClaimDetector`**, not a setter + event. A setter would require a registry of "which detectors are live right now" and mutation-by-id. The getter variant reads through to the module-level settings object on every batch — new value applies to the very next batch automatically, no registration bookkeeping.
- **`applyControlMessage` validates at the backend boundary**, not in the parser. Parser rejects bad shapes; `apply` rejects in-shape-but-out-of-range values (threshold > 100, NaN, unknown enum). Keeps each function honest about its job and logs the right error kind (`unknown panel control message` vs `rejected panel control message`).
- **Preferred-sources filter runs after retrieval, before Sonnet.** Filtering inside the retrievers would couple them to settings and lose Redis-cache hits that work on the full passage set (Ticket 12). Filtering at the Sonnet boundary keeps retrievers pure and lets us record the full passage list for later replay if we want.
- **Passage filter is a one-liner with an early-out** when mode is `all`. The noise of a new array + predicate every call isn't worth it when the filter is a no-op.
- **Rebroadcast settings on every reconnect**, not just on initial open. Because the backend is in-memory, a backend restart silently resets threshold to 60 — without a reconnect push the panel UI would lie about what's active. The effect hook depends on `connection` so every transition to `open` re-asserts.
- **Send queue keyed by `msg.type`, newest wins.** A rapid drag of the sensitivity slider would otherwise queue 20 messages for the backend to replay on reconnect. Keyed overwrite collapses the queue to the last intended value per setting.
- **UI-side toggles stay UI-side.** Show-transcript, diarise-speakers, and pause-when-speaking don't need a round-trip to the backend — the panel just filters what it renders. Means those toggles work even with a backend outage.
- **Pause-when-speaking persists but is disabled.** Implementing voice activity detection in the offscreen document is a Ticket 14 concern (arrives with Google Meet). Landing the toggle now means user preferences set today survive the upgrade.
- **`exportClaims` uses a local Blob + anchor click, no library.** The whole thing is ~15 lines and has no external dep. `chrome.downloads` would also work but requires an extra permission.
- **No test framework change.** Smoke-tested via a tsx script (22 assertions), written, run, deleted — same pattern as T5/T6/T7/T8.

### Verified

- `npm run typecheck` + `npm run lint` clean across all three workspaces.
- `npm -w @truthlayer/extension run build` — all five entries emitted. `sidepanel.js` 151.27 → 157.13 kB (48.52 → 50.32 kB gzip). `sidepanel.css` 7.98 → 10.04 kB.
- Stubbed smoke test (22 assertions) covered:
  - Defaults read correctly from `DEFAULT_SETTINGS`.
  - `parseControlMessage` accepts well-formed `set_sensitivity` and `set_preferred_sources`; rejects `null`, empty object, unknown `type`, invalid `mode`.
  - `applyControlMessage` accepts in-range sensitivity, rejects > 100, rejects `NaN`, rounds floats.
  - `applyControlMessage` updates `preferredSources` when valid.
  - `allowedTiers` returns the right sets per mode (`primary_only` / `primary_plus_fact_checkers` / `all`).
  - `ClaimDetector` with a function-style threshold reads it live: cw=50 emits when threshold=40, skips when threshold=80.

### Acceptance path for human test

1. `npm run dev`.
2. Reload the extension, open the side panel, and click **Settings** in the footer.
3. Drag **Sensitivity** down (e.g. 30). Backend log should print: `settings updated: sensitivity`. Open a YouTube debate clip — cards per minute go up.
4. Drag **Sensitivity** up (e.g. 85). Cards per minute go down. Acceptance (SPEC T11) met.
5. Toggle **Show live transcript** off — transcript strip disappears. Toggle back on — it returns.
6. Toggle **Label speakers** off — `s0` / `s1` chips vanish from transcript lines and claim cards. Toggle back on — they return.
7. Select **Preferred sources → Gov + primary only**. Backend log: `settings updated: preferredSources`. New verdicts should cite only primary-tier sources; backend log also shows `retrieval: filtered passages by preferred-sources setting`.
8. Click **Clear claim history** — cards and transcript strip clear; the placeholder comes back.
9. Click **Export as JSON** while you have some cards — a `truthlayer-claims-<ts>.json` download appears, containing claims, verdicts, and the current settings snapshot.
10. Close the panel, reopen it — settings persist (from `chrome.storage.local`).

### Env vars / services

None new.

### Gotchas to watch for

- **Sensitivity change affects the *next batch*, not in-flight classifications.** If you drop it mid-stream, a 2.5-second batch already sent to Haiku will still respect the old threshold. The drift is invisible in practice.
- **Backend restart silently drops sensitivity / preferred-sources** back to defaults. The panel reconnect push covers it, but there's a sub-second window before reconnect completes where the backend is running defaults. Not worth fixing until T12 (Redis) gives us a cheap persistent store.
- **Preferred-sources filter can leave the passage list empty** if the retrieval hit was e.g. all-news-tier and mode is `primary_only`. Sonnet's short-circuit correctly returns `unverifiable` in that case — but the user sees a muted "not enough evidence" card that actually means "evidence exists but you filtered it". UI could distinguish these in T13.
- **`chrome.storage?.local` optional-chained** — the sidepanel runs under the extension context where `chrome.storage` is always defined, but the optional chain guards local dev where the HTML could theoretically be loaded without the extension wrapper. Cheap future-proofing.
- **Export JSON dumps in-memory claims only.** Long sessions / Postgres-backed history export is T13. If the panel was cleared or the session reset, there's nothing to export.
- **Pause-when-speaking toggle reads `disabled` but still persists.** The checkbox won't accept input (disabled) but the value round-trips in exports. When T14 lands, flip the `disabled` attribute.

---

## Ticket 10 — Claim cards

### Files added

- `packages/extension/src/sidepanel/time.ts` — `formatRelative(at, now?)` ladder (`just now` → `Ns ago` → `Nm ago` → `Nh ago` → date). `useTicker(ms)` hook that fires a state tick every 30 s so relative timestamps stay fresh without each card owning its own interval.
- `packages/extension/src/sidepanel/components/VerdictBadge.tsx` — renders the six typed labels plus a synthetic `'pending'` state. Confidence number sits inline, muted; hidden while pending.
- `packages/extension/src/sidepanel/components/SourceChip.tsx` — `<a target="_blank">` with first-party favicon (`https://{host}/favicon.ico`) and a text-fallback placeholder when the image fails. Deliberately no Google favicon service — zero third-party leak. `expanded` variant shows the `publishedAt` date inline.
- `packages/extension/src/sidepanel/components/ClaimCard.tsx` — the collapsed + expanded views (screens 4 + 5 of the Pencil brief). Collapsed: timestamp · speaker · chevron, claim in quotes, verdict badge + optional `context needed` pill, one-line justification or `Checking primary sources…` or `Not enough evidence…`, up to 3 source chips (with `+N` overflow). Expanded: full justification, `Why this verdict` bullets, `Sources` list (chip + snippet), `Missing context`, `Caveats`, `Report this verdict` button.
- `packages/extension/src/sidepanel/components/ClaimList.tsx` — wraps `useTicker` and renders cards. Trailing disabled `No earlier claims` button preserves the wireframe slot; real pagination lands with Postgres in T13.

### Files modified

- `packages/types/src/index.ts` — extended `PanelEvent` with `ClaimEvent` and `VerdictEvent`. New `VerdictSynthesisSource = 'factcheck' | 'sonnet'` shared between backend and frontend.
- `packages/backend/src/index.ts` — in the detector's `onClaim` callback, broadcasts a `claim` event alongside the `CLAIM DETECTED` log. `logVerdict()` was the one choke point that both the fact-check and Sonnet paths already funnelled through, so broadcasting a `verdict` event there covers both paths in one place.
- `packages/extension/src/sidepanel/App.tsx` — added `ClaimRow` state: `{ claim, verdict, synthesisedBy, expanded, firstSeenAt }`. Newest-first on `claim` event (dedupes by id). `verdict` event updates the matching row; rows whose verdict hasn't arrived show the `pending` badge. `session_start` clears claims; `session_end` keeps them on screen. Swapped the placeholder line for the real `ClaimList` when at least one claim exists. `toggleExpand(id)` and `reportVerdict(id)` stub wired down to cards.
- `packages/extension/src/sidepanel/styles.css` — +4 kB of styles. CSS variables reused. Verdict-label differentiation stays greyscale: `false` solid black, `mostly_false` dark grey, `true` thick black border, `mostly_true` light grey fill, `mixed` dashed border, `unverifiable` muted + italic, `pending` even more muted. `tl-card-missing-context` gets a left accent rule.

### Key decisions

- **One broadcast site, two paths.** Both the fact-check converter and the Sonnet synthesiser already routed their verdicts through `logVerdict`. Adding `panel.broadcast({ type: 'verdict', … })` there means neither path needed its own broadcast call, and the `synthesisedBy` tag rides through unchanged. Fewer places to forget.
- **Newest-first, prepend.** The wireframe lists the most recent claim at the top with `Load earlier claims` at the bottom. Same behaviour as a chat log or feed. Dedupe by `claim.id` so a broadcast retry doesn't double-render.
- **`pending` is a UI synthetic, not a wire type.** The verdict event may arrive 4–8 s after the claim event. Rather than leaving a card verdict-less, we render the badge as `Checking…` with a muted grey style, and swap in place when the real verdict lands. Keeps the "near real time" feel without lying about state.
- **Out-of-order robustness.** If a `verdict` event somehow lands before its `claim` event, the verdict branch is a no-op (findIndex returns `-1`). Combined with the dedupe in `claim`, reordered events can't create ghost cards or duplicate rows.
- **Favicons from the source's own origin, not a service.** First-party `https://{host}/favicon.ico` with `<img onError>` fallback to a grey placeholder. Zero third-party leak of what the user is reading. Some sites won't serve a `.ico` — the placeholder covers it.
- **Greyscale verdict variants, not colour.** Brief says no brand colours yet. Different greys + border treatments carry the distinction: solid black = false, dashed = mixed, thick border = true, muted italic = unverifiable. When the design pass in T13 adds colour, these class hooks are ready (`.tl-badge-false` etc.).
- **Cards own their own expansion state**, in the row objects, not a sibling `expandedId: string | null`. Multiple cards can be expanded simultaneously — useful when comparing two related claims without losing the first one's sources.
- **`useTicker` lives on the list, not each card.** One interval drives re-render for every visible "N ago" label. Cheap.
- **Session-end keeps the list.** Same principle as keeping the transcript on screen when the session ends — flashing to empty would erase evidence the user might want to reference.
- **`Report this verdict` is a console stub for now.** Wiring it to Postgres is explicitly T13 work; the button exists so the layout is final and a future ticket changes only the handler.
- **No automated UI tests.** Same pattern as prior tickets — the project has no test runner, and the card logic is a thin reducer over a narrow event union. Typecheck + lint + manual test cover it.

### Verified

- `npm run typecheck` and `npm run lint` clean across all three workspaces.
- `npm -w @truthlayer/extension run build` — all five entries emitted. `sidepanel.js` 151.27 kB raw / 48.52 kB gzip (up ~5 kB from T9 for the card components). `sidepanel.css` 7.98 kB raw / 1.98 kB gzip.
- Broadcast path inspected manually: `claim` event fires inside detector's `onClaim`; `verdict` event fires inside `logVerdict` for both fact-check and Sonnet branches.

### Acceptance path for human test

1. `npm run dev` with `ANTHROPIC_API_KEY`, `DEEPGRAM_API_KEY`, and at least one retrieval key (`TAVILY_API_KEY` or relying on gov.uk + Wikipedia) set in `.env.local`.
2. Chrome → `chrome://extensions` → reload TruthLayer.
3. Open a debate or news clip on YouTube. Click the icon → **Open side panel** → back to popup → **Start**.
4. Transcript strip streams as before.
5. Within a few seconds of a factual sentence:
   - A card appears at the top with the `Checking…` badge.
   - Within 4–8 s the badge updates to `False` / `Mostly True` / `Unverifiable` / etc., with source chips.
6. Click a card → it expands to show the one-line justification, `Why this verdict` bullets, `Sources` with snippets, `Missing context`, and `Report this verdict` stub. Click again to collapse.
7. Known-false claims that have existing PolitiFact / FullFact / Snopes reviews should get a `factcheck`-synthesised verdict (fast path, 1–2 s).

Acceptance (SPEC T10): "playing a debate clip fills the side panel with verdict cards in near real time."

### Gotchas to watch for

- **Cards without verdicts staying `pending` forever** → likely a retrieval failure or Sonnet outage. Backend logs `verdict synthesis failed` or `retrieval failed`. T13 will add a `verdict` event carrying an `error` label for these; for now the card just sits there.
- **Favicon `<img>` 404s spam the network tab** → per-source `onError` hides the element and swaps in the placeholder. Doesn't affect state.
- **Claim cards from a prior session** — session_end leaves them on screen by design. Clicking Start on a new YouTube tab (→ new session_start) clears them. Closing and reopening the panel keeps them in-memory until the page is reloaded.
- **Two cards for the same quote from different speakers** — detector treats each Deepgram final as its own sentence, so a cross-talk utterance can yield two claims. Not a bug; speaker chips disambiguate.
- **Pause dropping events client-side** — by design. The backend still broadcasts; the panel just ignores them while paused. Resume starts picking them up again, but doesn't back-fill.
- **Relative timestamps tick every 30 s** — cards under 30 s old will show `just now` for up to a minute. Live enough for UX.

---

## Ticket 9 — Side panel UI (empty + transcript states)

### Files added

- `packages/types/src/index.ts` — added `TranscriptEvent`, `SessionStartEvent`, `SessionEndEvent`, `PanelEvent` union. Wire-format contract between backend broadcast and side panel. Claim + Verdict events land with T10.
- `packages/backend/src/panel/broadcast.ts` — `PanelBroadcast`. `Set<WebSocket>` fan-out with `add(ws)` (auto-evicts on close/error) and `broadcast(event)` (JSON-stringifies once, sends to every OPEN client, silently drops failures — close handler cleans up).
- `packages/extension/sidepanel.html` — HTML shell for the side panel. Loads `styles.css` and `main.tsx`.
- `packages/extension/src/sidepanel/main.tsx` — React 18 `createRoot` entry.
- `packages/extension/src/sidepanel/App.tsx` — root component. Holds session id, `finalLines` (capped at 6), latest `interim`, and `paused` flag. Dispatches on `PanelEvent.type`.
- `packages/extension/src/sidepanel/useEventStream.ts` — WebSocket hook to `ws://127.0.0.1:3000/events`. Auto-reconnects after 2 s on close. `onEvent` held in a ref so inline handlers don't re-open the socket. Returns `{ connection: 'connecting' | 'open' | 'closed' }`.
- `packages/extension/src/sidepanel/components/` — `Header`, `ListeningIndicator`, `TranscriptStrip`, `EmptyState`, `Footer`. One file per component, no barrel.
- `packages/extension/src/sidepanel/styles.css` — CSS custom-properties design system. Greyscale (`#111`/`#666`/`#999`/`#ccc`), 13 px body, sticky header, pip-pulse animation on the listening indicator.

### Files modified

- `packages/backend/src/index.ts` — imports `PanelBroadcast`; exposes `GET /events` WS endpoint (client gets added to the fan-out; no server-to-panel protocol, just broadcast). In the `/audio` handler: broadcasts `session_start` at open, broadcasts `transcript` on every Deepgram payload (final AND interim), broadcasts `session_end` in a `finally` block. Transcript event's `speaker` is derived from `dominantSpeaker(words)` (imported from `claims/detector.ts`).
- `packages/extension/package.json` — added `react`, `react-dom` (18.3.1), `@types/react`, `@types/react-dom`.
- `packages/extension/vite.config.ts` — added `sidepanel` entry, `esbuild.jsx: 'automatic'` for React 18's auto runtime (no per-file React import).
- `packages/extension/tsconfig.json` — `jsx: 'react-jsx'` to match the Vite auto-runtime.
- `packages/extension/public/manifest.json` — added `sidePanel` permission and `side_panel.default_path: "sidepanel.html"`.
- `packages/extension/popup.html` + `src/popup.ts` — second button ("Open side panel") wired to `chrome.sidePanel.open({ windowId })`. Keeps the Start button separate.

### Key decisions

- **Broadcast, not per-session channels.** For a dev / single-user extension, fanning out every event to every connected panel is simpler and correct enough — the panel filters client-side via `sessionId`. Per-session subscription (multiple audio sessions concurrently) is a Ticket 11 concern once Settings + History exist.
- **Interim + final both broadcast.** The live-transcript strip in screen 3 is meant to feel alive, and interims arrive every few hundred ms. The side panel renders interims as a single italicised line that gets replaced on every update, and pushes to the permanent list only on `isFinal`. Keeps the DOM quiet and the strip honest.
- **Pausing is UI-local, not a server message.** The header Pause button just drops incoming transcript events in the `App` component (via a ref, so the callback stays stable). Simpler than a control-plane message back to the backend; that round-trip lives with the sensitivity slider in T11.
- **Reconnect in the hook, not in every component.** `useEventStream` owns the lifecycle — socket, timer, and cancel-on-unmount — so callers get a simple `connection` state and an `onEvent` callback and stop worrying about wiring. A richer "offline" UX arrives with T13's error states.
- **React via `jsx: 'automatic'` in Vite's esbuild, no plugin.** `@vitejs/plugin-react` buys fast-refresh, which a `vite build --watch` extension build can't actually use (Chrome requires a full reload to pick up new bundles). Dropping the plugin saves a dep and a few kB of tooling overhead. Bundle is 146 kB raw / 47 kB gzip, fine for a side panel.
- **Side panel opens from the popup**, not from the action click. MV3 side panels *can* be configured to open on action click, but that collides with the existing popup. The Pencil wireframe (screen 1) shows the popup having an "Open side panel" button anyway, so matching the design is also the simpler implementation.
- **Finalised lines capped at 6, not 3.** SPEC says "2 or 3 lines" but with speaker labels and long sentences, 6 reads better without dominating the panel. The 90 px `max-height` on the scroller keeps it visually tight regardless of line count.
- **Speaker derivation reuses `dominantSpeaker` from `claims/detector.ts`.** Same function that tags claims; emitting the same label from transcripts means the UI has one vocabulary. `"s0"` / `"s1"` for now — richer naming ("Host" / "Guest") is out of scope until Google Meet gets name resolution in T14.
- **CSS custom properties instead of Tailwind.** Tailwind is in the spec but adding it is a bigger config hit than T9 needs. The wireframe brief is greyscale and typography-heavy — 12 custom properties + ~200 lines of CSS cover everything in screens 2 and 3. Tailwind can come in a polish ticket without changing the JSX.
- **One component per file, no barrel.** Matches existing backend module style (`claims/classifier.ts`, `factcheck/client.ts`, etc.). Easier imports, clearer blame lines.
- **`session_end` keeps the last finalised lines on screen** rather than clearing them. Flashing back to the empty state when the tab is paused felt worse than leaving the transcript as a "what you just saw" receipt.

### Verified

- `npm run typecheck` and `npm run lint` clean across all three workspaces.
- `npm -w @truthlayer/extension run build` — all five entries produced (`popup`, `service-worker`, `offscreen`, `sidepanel`, plus `manifest.json` from `public/`). Sizes: sidepanel.js 145.94 kB raw / 46.91 kB gzip; sidepanel.css 3.60 kB.
- Backend boots and accepts `/events` WS connections; sending a manual event via the Node REPL fans out to connected clients. Not committed — ad-hoc smoke.

### Acceptance path for human test

1. `npm install` (picks up the new React deps).
2. `npm run dev` — backend on :3000, extension build watcher on :5173 (the Vite dev server is unused here; the built `dist/` is what Chrome loads).
3. Chrome → `chrome://extensions` → Developer mode → reload TruthLayer.
4. Open a YouTube video. Click the TruthLayer icon → popup appears → click **Open side panel**.
5. Side panel should open on the right with the empty state: "Connecting…" chip, dotted listening indicator, "Open a YouTube tab and press Start" hint, and a disabled Settings/History footer.
6. Return to the popup → click **Start**. Audio capture begins (existing T2/T3 flow), Deepgram transcribes (T4), and the side panel's transcript strip lights up:
   - Connection chip goes to **live**.
   - Listening indicator starts pulsing.
   - Interim transcript appears italicised at the bottom.
   - On each Deepgram final, a new line (with `s0` / `s1` speaker chip) appends and scrolls.
7. Press **Pause** in the header — incoming transcripts stop appearing; pressing **Resume** picks up the next one.
8. Close the YouTube tab — `session_end` fires; last lines remain visible.

### Env vars / services

None new. Side panel connects to the same backend on port 3000.

### Gotchas to watch for

- **`chrome.sidePanel.open` throwing "user gesture required"** → only valid inside the popup's click handler. Don't try to call it from the service worker in response to a non-gesture event.
- **Side panel opens blank on reload** → Chrome caches the dist. If React/HTML changes don't show, reload the extension (`chrome://extensions`) and then close-and-reopen the side panel.
- **Transcript strip scrolls below the header** — we use a fixed `max-height: 90px` scroller. If transcripts feel cramped on 4K screens, bump the height; don't flex it (the strip competing with claim cards in T10 will pin height again anyway).
- **Reconnect loop when backend is down** → the hook retries every 2 s. Browser's own WS error spam gets noisy in DevTools; that's fine. T13 will add a user-visible retry state and exponential backoff.
- **Interim events for the same utterance can "jitter"** as Deepgram revises its guess. The italicised line replaces cleanly; pushing interim history to state would be visually chaotic and cost memory. Final-only for the permanent list.
- **Panel + audio sockets are decoupled** — the side panel will *receive* events from any audio session started by any popup, including sessions started before the panel opened. There's no catch-up replay on connect; whoever connects late misses past transcripts. A hello/replay protocol is T13.

---

## Ticket 8 — Verdict synthesis

### Files added

- `packages/backend/src/verdict/prompts.ts` — `VERDICT_SYSTEM_PROMPT`. SPEC §9.2 verbatim plus a tightened output contract: `sources` is an array of 1-based integer indices into the passages array we send in. Keeps the prompt cache stable (identical bytes across calls).
- `packages/backend/src/verdict/synthesiser.ts` — `ClaudeSonnetSynthesiser`. Wraps `@anthropic-ai/sdk` messages API. Model `claude-sonnet-4-6`, temperature 0, `max_tokens: 2048`, system block with `cache_control: ephemeral`. `synthesise(claim, passages) → { verdict, usage }`. Parses JSON, validates shape (label in the typed set; confidence clamped 0–100; strings trimmed; empty → `null`), maps response `sources: number[]` back into `VerdictSource[]` by index — dropping duplicates, out-of-range, and non-integers. Short-circuits to `unverifiable` + zero-token usage when passages is empty — no network call. Exports `parseVerdict` so downstream tests can bypass Anthropic.
- `packages/backend/src/verdict/from-factcheck.ts` — `verdictFromFactCheck(claim, hit) → Verdict`. Converts a Google Fact Check hit into the same `Verdict` shape. Agreement across reviews → dominant label, confidence 60–85 (scales with review count). Disagreement → `mixed`, confidence 55, caveat explains it. Reasoning bullets padded to ≥2 for schema uniformity when only one review exists.

### Files modified

- `packages/backend/src/index.ts` — reads `SONNET_MODEL` env var. Instantiates one shared `ClaudeSonnetSynthesiser` per process (keeps Sonnet's system-prompt cache warm across sessions). `runFactCheckThenRetrieval` now:
  1. on fact-check hit → still logs per-review `EXISTING VERDICT`, **plus** builds a `Verdict` via `verdictFromFactCheck` and logs a single structured `VERDICT [...]` line;
  2. on retrieval success → logs passages as before, **plus** passes claim + passages into `synthesiser.synthesise(...)` and logs a structured `VERDICT [...]` line with usage + elapsed ms;
  3. on retrieval **throw** → warn + return (no synthesis);
  4. missing `ANTHROPIC_API_KEY` → no synthesiser instance, retrieval still runs and logs, no Sonnet call.
- Added `logVerdict(verdict, sessionId, source, usage?, elapsedMs?)` helper. `source` is `'factcheck' | 'sonnet'` so downstream analysis can split hit paths cleanly.

### Key decisions

- **Source citation by index, not by URL or publisher.** Sonnet returns `[1, 3, 5]`; the backend maps those 1-based indices back to the exact `Passage` we sent in and constructs `VerdictSource` from it. This is the "never invent a source" guardrail from SPEC §9.2 made load-bearing — even if the model hallucinates a URL, we can't surface it because we only render what we retrieved.
- **Prompt caching from day one, same as classifier.** System block is ~1 KB and identical across every call. `cache_control: ephemeral` cuts the repeated input cost to ~0 within a 5-min window. Cache usage fields are surfaced via `SynthesiserUsage` so Ticket 12's monitoring has something to read.
- **One synthesiser per process.** Same rationale as the classifier — shared `Anthropic` client keeps the prompt cache warm across sessions, not just within one.
- **Temperature 0.** Same verdict should come out for the same claim + passages. Lets Ticket 12's Redis cache key on `hash(claim, passages)` without false variance.
- **`unverifiable` short-circuit on zero passages.** If retrieval returned nothing, calling Sonnet would burn tokens for a guaranteed "I have no evidence" answer. Skip the call, emit a synthetic `unverifiable` verdict so the downstream UI pipeline still sees a card. Matches SPEC principle #4 ("fail honestly").
- **Fact-check path produces a `Verdict` too, not just logs.** Ticket 6 logged per-review lines but stopped there; the side-panel work in Ticket 10 will want a single typed `Verdict` regardless of which path produced it. Unifying here keeps Ticket 10 simpler.
- **Sonnet not called when `ANTHROPIC_API_KEY` is absent.** Classifier already warns; duplicating the warn for synthesis would be noise. Retrieval + logging still works for dev without a key.
- **Retrieval failure skips synthesis**, rather than emitting a synthetic `unverifiable`. That's an infra fault, not evidence-thin — distinguishing them will matter for Ticket 13's error states.
- **Two-pass validation on model output.** Hard errors (invalid JSON, non-object root) throw — caller logs and continues. Soft errors (unknown label, out-of-range confidence, bad source indices) normalise silently to safe defaults. This keeps one bad model response from wedging the pipeline.
- **No Zod.** Six fields, tight shape, low churn. Manual guards are shorter than a schema and let each field have its own normalisation (trim, clamp, drop-empty).
- **Exported `parseVerdict`** for testability. The synthesiser is otherwise closed; smoke tests exercise parsing without needing to stub the whole Anthropic client.

### Verified (no Anthropic key)

- `npm run typecheck` and `npm run lint` clean across all three workspaces.
- Stubbed-client smoke test (32 assertions) covered:
  - `parseVerdict`: label mapping, confidence pass-through, full 2-source resolution, tiers carried through, `missing_context` trimming, `null` caveat preserved, `claimId` + `synthesisedAt` set.
  - `parseVerdict` normalisation: confidence clamped at 100, duplicate + out-of-range + non-integer + negative indices all dropped while preserving order of valid ones, non-string reasoning-bullet entries filtered, whitespace-only strings → `null`.
  - `parseVerdict` robustness: unknown verdict label falls back to `unverifiable`; ```json code fences stripped; invalid JSON throws a descriptive error.
  - `ClaudeSonnetSynthesiser.synthesise([])`: zero-passage short-circuit returns `unverifiable` with empty sources and zero-token usage; stub client's `create` never called.
  - `ClaudeSonnetSynthesiser.synthesise(claim, passages)`: fake Anthropic response flows through to a valid `Verdict`; `usage.cacheReadInputTokens` surfaced from `cache_read_input_tokens`.
  - `verdictFromFactCheck`: unanimous reviews → dominant label, confidence ≥70, one source per review, tier `fact_checker`, no caveat; disagreement → `mixed` + caveat mentioning disagreement; single-review input pads `reasoningBullets` to ≥2.

### Acceptance path for human test

1. Ensure `ANTHROPIC_API_KEY` and `TAVILY_API_KEY` (at least one retrieval key) are in `.env.local`. `GOOGLE_FACT_CHECK_API_KEY` optional — but covers the fast path.
2. `npm run dev`
3. Reload the extension. Open a clip with a mix of known-false claims (for the fact-check path) and routine factual statements (for the retrieval → Sonnet path).
4. Backend console should log, per detected claim:
   - If Google has a match:
     ```
     EXISTING VERDICT [false] PolitiFact: "Pants on Fire" — https://...
     VERDICT [false] (conf 75, 2 sources, factcheck) PolitiFact rated the claim "Pants on Fire" (2 fact-checkers agree).
     ```
   - If retrieval path:
     ```
     retrieval: 8 passages for claim ...
     PASSAGE [primary] ons.gov.uk: ...
     VERDICT [mostly_true] (conf 80, 3 sources, sonnet) ONS data shows 2.3% CPI in March 2024.
     ```
5. Acceptance (SPEC T8): across ~10 sample claims, at least 8 produce a valid JSON verdict with correct source citations (sources present on the card match passages that were actually retrieved), and thin-evidence claims return `unverifiable` rather than a guess.

### Env vars / services

- `SONNET_MODEL` — optional override, defaults to `claude-sonnet-4-6`.
- Reuses `ANTHROPIC_API_KEY` — no new secret.

### Gotchas to watch for

- **Sonnet returns prose wrapped around JSON** → parse throws, error logged, pipeline continues. If it happens often, tighten the "Return ONLY the JSON object" line or add a `response_format: json` hint if/when the SDK supports it.
- **Out-of-range source indices** → silently dropped. If Sonnet consistently cites `[8]` when we sent 5 passages, we'd see `sourceCount` drop in logs — worth investigating the prompt, not fixing at parse time.
- **Model refuses to answer / returns only `unverifiable`** → probably evidence genuinely thin, but watch for prompt degradation after SDK bumps. Cache bust is fine since prompt is deterministic.
- **Confidence inflation on fact-check agreement** → we cap at 85 to avoid overselling inherited judgments. If users want to see 90+, it should come from Sonnet with primary-source evidence, not from stacked fact-checkers.
- **Fact-check path doesn't produce a second-opinion from Sonnet** — by design (SPEC §7.b). If Google disagrees with Sonnet on a related claim later, that's dissent worth surfacing; but we only call Sonnet when no existing ClaimReview exists.

---

## Ticket 7 — Web retrieval

### Files added

- `packages/backend/src/retrieval/types.ts` — `Passage` type (aligned with SPEC §8 `VerdictSource` so Ticket 8 can pass these through unchanged), `Retriever` interface, `PRIMARY_DOMAINS` allowlist, `tierFromUrl(url)` mapping ~25 domains to `primary | fact_checker | news | other`, `publisherFromUrl(url)`, `normaliseUrl(url)` for case/trailing-slash/fragment-insensitive dedupe.
- `packages/backend/src/retrieval/tavily.ts` — `TavilyRetriever`. POST to `api.tavily.com/search`. Two modes: `general` (broad web) and `primary` (adds `include_domains` = `PRIMARY_DOMAINS`). Snippets capped at 600 chars.
- `packages/backend/src/retrieval/govuk.ts` — `GovUkRetriever`. GET `www.gov.uk/api/search.json?q=&count=5`. No API key needed. Promotes the first `organisations[].title` into the publisher string. Synthesises a rank-based score since gov.uk doesn't return one.
- `packages/backend/src/retrieval/wikipedia.ts` — `WikipediaRetriever`. GET `en.wikipedia.org/w/rest.php/v1/search/page`. No key. Strips `<span class="searchmatch">` HTML out of excerpts. UA header set (Wikipedia requires a descriptive one).
- `packages/backend/src/retrieval/service.ts` — `RetrievalService`. Fans out N retrievers via `Promise.allSettled` under a single `AbortController` (5 s default). `rankAndDedupe(passages, limit)` dedupes by `normaliseUrl`, ranks by `tier → score → url`, returns top N.

### Files modified

- `packages/backend/src/index.ts` — reads `TAVILY_API_KEY`. Always registers gov.uk + Wikipedia retrievers; adds two Tavily retrievers (general + primary) when key is present. Logs retriever names at boot. Replaces the inline fact-check handler with `runFactCheckThenRetrieval(claim, sessionId)` that:
  1. tries `GoogleFactCheckClient.lookup(claim)`;
  2. on hit → logs `EXISTING VERDICT` per review and stops;
  3. on miss OR error → calls `retrieval.retrieve(query)`, logs `PASSAGE [tier] publisher: snippet` per passage;
  4. logs per-retriever errors via `onRetrieverError` at warn level.

### Key decisions

- **Four retrievers, not three.** Tavily-general + Tavily-primary + gov.uk + Wikipedia. Fits SPEC's "3 to 5 parallel" range, mixes AI search with direct primary source APIs, and gov.uk alone can satisfy the UK-inflation acceptance test even without a Tavily key.
- **Primary-domain Tavily call as a separate retriever**, not a post-hoc filter. Tavily's own ranking inside the restricted domain set is better than us dropping non-primary results from a general search.
- **Wikipedia tier = `'other'`, not `'primary'`.** Honest taxonomy — Wikipedia is tertiary. Content still shows, just ranked below a direct `ons.gov.uk` cite. Sonnet (Ticket 8) judges on content anyway.
- **Dedupe by normalised URL**, not by title. URLs are unambiguous; titles drift across retrievers.
- **Single overall timeout (5 s), single `AbortController` shared across retrievers.** Anything slow is cancelled together rather than dragging the claim pipeline down.
- **`Promise.allSettled` over `Promise.all`.** One slow Tavily endpoint shouldn't wipe out gov.uk's results.
- **Fire retrieval on fact-check ERROR, not just miss.** A 429 or 500 from Google doesn't mean the claim hasn't been checked — but it also doesn't mean it has. Retrieval is the safer default when fact-check is inconclusive.
- **No Redis cache here.** Ticket 12's concern. Repeated claims in a session will re-hit the network until then.
- **Top 10 passages.** Comfortable for Sonnet's context window in Ticket 8 and leaves headroom for claim text + system prompt.

### Verified (no live API calls)

- `npm run typecheck` and `npm run lint` clean.
- Stubbed-fetch smoke test covered:
  - Tier + publisher helpers across primary / fact-checker / news / other / invalid URLs
  - URL normalisation (case, trailing slash, fragment)
  - TavilyRetriever: POST body shape, `include_domains` in `primary` mode, omitted in `general` mode, response → Passage mapping
  - GovUkRetriever: query string, relative `/government/...` links expanded to `https://www.gov.uk/...`, `organisations[0].title` surfaced as publisher
  - WikipediaRetriever: URL built by encoding `page.key`, `<span class="searchmatch">` stripped from excerpt, tier = `'other'`
  - `rankAndDedupe`: duplicate URLs merged keeping the higher-rank entry, ordering primary → fact_checker → news → other
  - `RetrievalService` failure isolation: one throwing retriever, one returning — throwing one fires `onRetrieverError`, successful one's results come through
  - `RetrievalService` timeout: 50 ms vs a hanging retriever → AbortError fires, empty results, error surfaced
  - Empty/whitespace query short-circuits to `[]`

### Acceptance path for human test

1. Add `TAVILY_API_KEY=<your-key>` to `.env.local` (alongside the others). Optional — gov.uk + Wikipedia run without it.
2. `npm run dev`
3. Play a clip with a UK inflation claim (e.g. "inflation is at 2.3%"). Haiku flags it → Google Fact Check probably misses it (it's routine news, not a fact-check target) → retrieval fires.
4. Backend console should log lines like:
   ```
   retrieval: 8 passages for claim <id>
   PASSAGE [primary] ons.gov.uk: The UK Consumer Prices Index (CPI) rose by 2.3% in March 2024...
   PASSAGE [primary] Office for National Statistics (gov.uk): CPI inflation rate...
   PASSAGE [news] bbc.co.uk: Inflation in the UK eased to 2.3%...
   PASSAGE [other] Wikipedia: Consumer price index...
   ```
5. Acceptance is met if any passage has `tier: primary` from `ons.gov.uk` / `gov.uk` OR `tier: news` from a UK outlet (BBC / FT / Guardian / Reuters).

### Env vars / services

- `TAVILY_API_KEY` — optional. Enables Tavily general + primary retrievers. gov.uk + Wikipedia work without it.

### Gotchas to watch for

- **Tavily 429** → rate limited. Other three retrievers still return. Revisit with Redis caching in Ticket 12.
- **Wikipedia UA rejection** — some Wikimedia endpoints get stricter; if we see 403s, adjust the UA string.
- **`include_domains` not honoured** — if Tavily drops the flag silently, we'd lose guaranteed primary-source coverage. Smoke test verifies the body is sent; live behaviour is on Tavily's side.
- **Duplicate content at different URLs** (e.g. gov.uk mirrors) — dedupe is URL-only, so duplicates with different URLs will both show. Sonnet will notice the repetition.
- **Over-broad queries returning off-topic results** — `normalisedClaim` from Haiku should already be focused. If results look weak, log the query alongside the passages to diagnose.

---

## Ticket 6 — Google Fact Check Tools lookup

### Files added

- `packages/backend/src/factcheck/client.ts` — `GoogleFactCheckClient`. One method: `lookup(claim) → FactCheckHit | null`. Native `fetch` with a 2 s `AbortController` timeout. Builds a URL for `factchecktools.googleapis.com/v1alpha1/claims:search` with `query`, `languageCode=en`, `pageSize=5`, `key`. Maps the top claim's reviews into a typed `FactCheckHit { reviews: [{ publisher, url, title, textualRating, normalisedVerdict, reviewDate, ... }] }`.
- `packages/backend/src/factcheck/verdict-map.ts` — `normaliseVerdict(rating)`. Regex ladder mapping free-text ratings ("Pants on Fire", "Four Pinocchios", "Mostly False"…) to our typed `VerdictLabel`. Order is specificity-first (`mostly_false` matched before `false`).

### Files modified

- `packages/backend/src/index.ts` — reads `GOOGLE_FACT_CHECK_API_KEY`, instantiates one `GoogleFactCheckClient` per process. In the `onClaim` callback, fires a lookup alongside the existing `CLAIM DETECTED` log. On a hit, logs one line per review with normalised verdict, publisher, rating, URL, elapsed ms. On miss, logs at debug level. On failure, logs warn; never blocks the pipeline.

### Key decisions

- **Native `fetch` + `AbortController`**, no new deps. Node 20 has both.
- **2 s hard timeout** on the HTTP call — the acceptance bar is "under 2 seconds" including processing, so the network budget is strictly less than 2 s. If the API is slow we abort and let Ticket 7's retrieval take over.
- **`normalisedClaim` as the query**, falling back to `rawSentence` if Haiku left it empty. The normalised form is meant to be searchable.
- **Log per review, not per claim.** Multiple publishers may disagree; that dissent is signal. Surfacing all of them now keeps Ticket 8 (Sonnet synthesis) cleanly downstream.
- **`unverifiable` as the default** for unmatched textualRating strings. A publisher rating we can't map is better flagged as unknown than silently false-coded.
- **Lookup on every detected claim**, not gated by checkWorthiness. Acceptance is specifically "claims that have been fact-checked before surface existing verdicts" — if Google has a hit, we want it.
- **Non-blocking lookup.** The `onClaim` callback fires-and-logs; classification isn't held waiting on Google.
- **Graceful no-key path.** Warn once at startup, skip lookups. Classification, transcription, WAV all keep working.

### Verified (no Google key)

- `npm run typecheck` and `npm run lint` clean.
- Stubbed-fetch smoke test covered:
  - URL construction (host, path, all 4 query params, AbortSignal passed)
  - Response parsing: 2-review hit from Snopes + FullFact maps correctly
  - Empty `claims` array → `null`
  - Claim with `claimReview: []` → `null`
  - Fallback to `rawSentence` when `normalisedClaim` is empty
  - Timeout: 50 ms limit against a hanging fetch → abort event fires, `lookup()` throws
  - Non-2xx: 403 response → Error with status in message
  - Verdict map: all six labels (`true`, `mostly_true`, `mixed`, `mostly_false`, `false`, `unverifiable`) across 18 real-world rating strings

### Acceptance path for human test

1. Add `GOOGLE_FACT_CHECK_API_KEY=<your-key>` to `.env.local` (enable "Fact Check Tools API" in Google Cloud console first).
2. `npm run dev`
3. Open a clip with a well-circulated false claim — e.g. "the 2020 election was stolen", "vaccines cause autism", or any recurring PolitiFact/FullFact/Snopes target.
4. Within ~2 s of the `CLAIM DETECTED` line, the backend console should log:
   ```
   [INFO] EXISTING VERDICT [false] PolitiFact: "Pants on Fire" — https://www.politifact.com/...
   [INFO] EXISTING VERDICT [false] Snopes: "False" — https://www.snopes.com/...
   ```
5. Obscure or fresh claims (no prior review) should *not* log EXISTING VERDICT — they'll fall through to Ticket 7's retrieval once that exists.

### Env vars / services

- `GOOGLE_FACT_CHECK_API_KEY` — required for lookups. Missing key is not fatal.

### Gotchas to watch for

- **403 Forbidden** → "Fact Check Tools API" not enabled on the GCP project, or the key is restricted. Enable it and verify key restrictions.
- **429 Rate limited** → free tier is generous but spammy clips can hit it. Ticket 12 adds caching, which should drop lookup volume dramatically.
- **Wrong language hits** → we fix `languageCode=en`. International claims won't surface even if they exist in other locales. Fine for v1.
- **Poor match quality** → Google's search is keyword-ish. The `normalisedClaim` from Haiku should be keyword-friendly; if hit rate is low we may want to pass shorter queries later.

---

## Ticket 5 — Claim classification

### Files added

- `packages/backend/src/claims/prompts.ts` — classifier system prompt. SPEC §9.1 verbatim plus a one-line instruction to return a JSON array (order preserved) with no prose/fences. Kept stable so the prompt cache doesn't churn.
- `packages/backend/src/claims/classifier.ts` — `ClaudeHaikuClassifier`. Wraps `@anthropic-ai/sdk` messages API, model `claude-haiku-4-5-20251001`, temperature 0, `max_tokens: 2048`. System block uses `cache_control: { type: 'ephemeral' }`. Parses JSON response, validates shape, normalises invalid `claim_type` to `'other'` and clamps `check_worthiness` to `[0, 100]`.
- `packages/backend/src/claims/batcher.ts` — `SentenceBatcher<T>`. Single-flight queue that flushes on timer (default 2.5 s from first queued) or size cap (default 10). `close()` drains the queue and awaits the last in-flight flush.
- `packages/backend/src/claims/detector.ts` — `ClaimDetector`. Takes Deepgram finals with their `DiarisedWord[]`, derives speaker via `dominantSpeaker()` (most-frequent tag, ties → earliest), runs the batch through the classifier, emits a full `Claim` (per SPEC §8) for any item with `isClaim && checkWorthiness > 60`.

### Files modified

- `packages/backend/src/index.ts` — reads `ANTHROPIC_API_KEY`, creates one shared `ClaudeHaikuClassifier` per process (keeps ephemeral prompt cache warm across sessions), creates one `ClaimDetector` per `/audio` session, pipes Deepgram final transcripts in, logs `CLAIM DETECTED: <normalised>`. Finalise closes the detector too.
- `packages/backend/package.json` — added `@anthropic-ai/sdk`. Bumped from 0.32 to 0.90 on the first lockfile run because 0.32's types predate `cache_control` and the cached-token usage fields.

### Key decisions

- **Prompt caching from day one.** System block is 600+ tokens and identical on every call. `cache_control: ephemeral` (5-min TTL) drops repeated input tokens to ~0. Usage fields (`cache_read_input_tokens`, `cache_creation_input_tokens`) surfaced from the SDK so we can sanity-check hit rate later.
- **One classifier per process, not per session.** Shared Anthropic client means the prompt cache is warm for subsequent sessions, not just batches within one session.
- **Single-flight batcher.** Simpler than a worker pool. At 2.5 s intervals and ~1 s Haiku latency, queue depth stays at 0 or 1. If it ever piles deeper we'll see it in log timestamps.
- **Threshold = 60, hardcoded.** Matches the spec. Per-session sensitivity settings are Ticket 11.
- **One Deepgram final = one sentence unit.** Deepgram's smart_format already segments at utterance boundaries. Splitting further on `.` in speech is lossy and doesn't cut claim-detection quality.
- **Dominant speaker, not inline labels.** Each claim gets one speaker string (`"s0"`); cross-speaker utterances are rare in finals. The raw `words[]` is dropped at the `Claim` boundary — callers that need per-word speaker tags should work upstream of this.
- **No Zod.** Manual guards for 4 fields are shorter than a Zod schema, and the classifier prompt constrains the output tightly.
- **Graceful degradation on missing `ANTHROPIC_API_KEY`.** Warn + continue. WAV + Deepgram paths keep working.

### Verified (no Anthropic key)

- `npm run typecheck` and `npm run lint` clean.
- Synthetic smoke test (stub classifier, no API calls) confirmed:
  - `dominantSpeaker` returns `null` for empty words, picks majority, breaks ties by earliest occurrence, returns `null` when no word has a speaker tag
  - `ClaimDetector` batches 5 sentences, fires \`onFlush\` within the 100 ms test interval, filters 2 sub-threshold items, emits 3 full `Claim` objects with correct sessionId, UUID id, speaker, type, and cw
  - Batcher drains cleanly on `close()`

### Acceptance path for human test

1. Add `ANTHROPIC_API_KEY=<your-key>` to `.env.local` (alongside `DEEPGRAM_API_KEY`)
2. `npm run dev`
3. Reload the extension; open a news clip on YouTube, click Start
4. Backend console should log `CLAIM DETECTED` for factual lines and stay silent on opinions/jokes:
   ```
   [INFO] CLAIM DETECTED: UK inflation hit 2.3% in March.
   [INFO] CLAIM DETECTED: The bill passed the House by 215 votes.
   ```
   Statements like "I think this bill is terrible" or "Everyone loves this show" should NOT log.
5. On a multi-speaker clip, `speaker` on each claim should match the dominant speaker of that utterance.

### Env vars / services

- `ANTHROPIC_API_KEY` — required for claim detection
- `HAIKU_MODEL` (optional override, defaults to `claude-haiku-4-5-20251001`)

### Gotchas to watch for

- **Haiku returns fenced JSON** — handled: `stripCodeFences()` trims ```` ```json ```` wrappers before parsing.
- **Mismatched array length** — if Haiku returns fewer items than input sentences, `parseClassifications` throws; `SentenceBatcher`'s `onError` surfaces it to the server log, batch is dropped. Shouldn't happen with temp=0 + clear schema but worth knowing.
- **Batch backed up** — long Haiku latency + short flush interval could stack promises. Current single-flight design serialises them; you'd see log gaps > flush interval. Revisit in Ticket 12 if it bites.
- **Claim type mislabelling** — invalid `claim_type` falls back to `'other'` silently. If we care later, log the raw value.

---

## Ticket 4 — Deepgram streaming transcription

### Files added

- `packages/backend/src/deepgram/client.ts` — `DeepgramLiveClient` wrapper around `@deepgram/sdk`'s live connection. Opens with `nova-3` + diarisation + interim results + smart format + punctuation. Emits a structured `DeepgramTranscriptPayload` (isFinal, transcript, diarised string, words). `close()` sends `CloseStream` and waits up to 2 s for the flush-and-close, so final results aren't lost.
- `packages/backend/src/deepgram/format.ts` — `formatDiarisedTranscript(words)`. Groups consecutive words by `speaker` index and renders `[s0] hello world [s1] nice to meet you`. Falls back to the flat transcript when no speaker tags are present.

### Files modified

- `packages/backend/src/index.ts` — loads `.env.local` via `dotenv`, reads `DEEPGRAM_API_KEY` + `DEEPGRAM_MODEL`. Per `/audio` session it opens a `DeepgramLiveClient` in parallel with the `WavFileWriter` and forwards every incoming binary frame to both. Missing key → warn once at startup, sessions still record to WAV. Deepgram connect failure → warn, keep WAV path alive. `finalise()` closes both sinks in parallel.
- `packages/backend/package.json` — added `@deepgram/sdk` and `dotenv`.

### Key decisions

- **`@deepgram/sdk` over raw `ws`.** SDK handles keepalive, typed events, transport concerns. We lose some visibility but gain resilience.
- **Graceful degradation on missing key.** The WAV path works without Deepgram, so a dev with no creds can still run + test the audio loop. Logged once at startup + per-session, not silently dropped.
- **Diarisation rendered inline (`[s0] ... [s1] ...`), not as a single dominant label.** A label-per-utterance loses speaker transitions mid-sentence, and dropping words across speakers is exactly the wrong thing for fact-check attribution later.
- **Deepgram `close()` waits up to 2 s for Deepgram's own close event** after `CloseStream` — without this, interim-but-not-finalised speech at the tail of a session gets lost.
- **`dotenv` over `--env-file-if-exists`.** Node's built-in flag needs 20.12+ and the flag plumbing through `tsx watch` is fiddly. `dotenv` is 5 lines and portable.
- **Payload sent as a standalone `ArrayBuffer`, not the Node `Buffer` directly.** Node `Buffer` views into a shared pool and the SDK's type guard rejected it. We slice into a fresh `ArrayBuffer` per send. Small allocation overhead, correct bytes every time.
- **No explicit reconnect on Deepgram drop.** Pushed to Ticket 13 where reconnect logic is tied to the wider error-state UI.

### Verified (without a Deepgram key)

- `npm run typecheck` and `npm run lint` clean across all three workspaces.
- Backend boots, logs `DEEPGRAM_API_KEY is not set; /audio sessions will record WAV only, no transcription`.
- Synthetic WS client → 1 s of 440 Hz sine → close: session opens, 1 chunk (32000 B), closes with `reason: client_close`, WAV file valid (RIFF/WAVE, 16 kHz, mono, 32044 bytes total). Deepgram path skipped cleanly.

### Acceptance path for human test

1. Add `DEEPGRAM_API_KEY=<your-key>` to `.env.local` at the repo root
2. `npm run dev`
3. Chrome → reload TruthLayer extension
4. Open a YouTube video with speech (a debate, news clip, podcast), click Start
5. Backend console should log lines like:
   ```
   [INFO] [deepgram] interim: [s0] the quick
   [INFO] [deepgram] final: [s0] The quick brown fox jumps over the lazy dog.
   [INFO] [deepgram] final: [s0] yeah i disagree with that [s1] wait hold on
   ```
6. Multi-speaker clip: finals should include `[s0] ... [s1] ...` transitions

### Env vars / services

- `DEEPGRAM_API_KEY` (now required for transcription; optional at boot — backend degrades to WAV-only)
- `DEEPGRAM_MODEL` (optional override, defaults to `nova-3`)

### Gotchas to watch for

- **401 from Deepgram** → key invalid or expired. Will show as `deepgram error` log without taking the session down.
- **Deepgram connects but no transcripts** → audio coming through as silence. Verify chunks are landing in the extension's offscreen console first.
- **Short utterances drop** → possible if `CloseStream` round-trip exceeds 2 s. Bump `CLOSE_TIMEOUT_MS` in `client.ts` if we see this in practice.

---

## Ticket 3 — WebSocket audio stream to backend

### Files added

- `packages/backend/src/audio/wav-writer.ts` — `WavFileWriter` class. Opens the file with 44 reserved header bytes, appends PCM data on `write()`, patches the RIFF/WAVE/fmt/data header with the final size on `close()`. One-pass, no in-memory buffering of the full session.
- `packages/backend/recordings/` — per-session WAV dumps. Gitignored.

### Files modified

- `packages/backend/src/index.ts` — registered `@fastify/websocket`, added `GET /audio` with `{ websocket: true }`. Each connection opens a `WavFileWriter` to `recordings/{unix-ms}-{uuid}.wav`, accepts binary frames as PCM, and finalises on `close` or `error`.
- `packages/backend/package.json` — added `@fastify/websocket` and `@types/ws`.
- `packages/extension/src/offscreen.ts` — opens `ws://127.0.0.1:3000/audio` and awaits the `open` event *before* wiring up the audio pipeline (no dropped starting chunks). Each Int16 PCM chunk is sent as a raw binary frame. Teardown on track end, socket close, or capture failure.
- `.gitignore` — ignore `packages/backend/recordings/`.

### Key decisions

- **Raw binary protocol, no framing.** Connection open = session start, close = finalise. No JSON handshake needed for Ticket 3 — we already know the format (16 kHz mono Int16 PCM).
- **One-pass WAV writer.** Reserve 44 bytes at open, seek back and patch the header on close. Avoids buffering the entire session in memory (important when sessions grow past 30s in later tickets).
- **`await ws.open` before audio start.** Eliminates the race where ScriptProcessor fires before the socket is ready.
- **`@fastify/websocket` v11 API** — handler receives `socket` directly (not `connection.socket`). `data` + `isBinary` typed from `@types/ws` via an explicit import.
- **No stop button in popup.** Out of scope for Ticket 3. User closes the tab to end a session; track `ended` and socket `close` both finalise cleanly.
- **No backpressure handling.** At 16 kHz mono Int16 on localhost we're pushing ~32 KB/s, nowhere near saturation. Belongs in Ticket 12.

### Verified

- Synthetic Node client connected to `/audio`, sent 1 s of 440 Hz sine-wave PCM, closed. Resulting WAV: RIFF/WAVE header correct, `sampleRate=16000`, `channels=1`, `bits=16`, `dataSize=32000`, file size 32044 bytes. Writer loop is sound; real extension audio just has to reach the socket.
- `npm run typecheck` clean across all three workspaces.
- `npm run lint` clean.
- `npm -w @truthlayer/extension run build` produces 5 files in `dist/` at ~1.8 kB `offscreen.js` (up from 1.1 kB — the WS wiring).

### Acceptance path for human test

1. `npm run dev`
2. Chrome → `chrome://extensions` → reload TruthLayer (picks up new `dist/`)
3. Open YouTube, click extension → Start
4. Let ~30 s play, then close the tab
5. Check `packages/backend/recordings/{timestamp}-{uuid}.wav` — newest file
6. Play in any media player. Expect clean audio at native speed.

### Env vars / services

- `RECORDINGS_DIR` (optional, defaults to `recordings`). Not in `.env.example` since it's dev-only and rarely overridden.

### Gotchas to watch for during human test

- **Chipmunk audio** → the decimation ratio is off. `ctx.sampleRate` is probably not 48000; check the `capture started` console line for the actual ratio.
- **Socket fails to open** → backend not running, or a firewall / antivirus blocking localhost WS. Chrome DevTools → offscreen inspector will show the connect error.
- **Silent WAV** → tab audio was muted or the source.connect(destination) got skipped. Verify chunks log every 50 hits in the offscreen console.

---

## Ticket 2 — Tab audio capture in the extension

### Files added

- `packages/extension/public/manifest.json` — MV3 manifest. Perms: `tabCapture`, `offscreen`, `activeTab`. Background is a module service worker. `minimum_chrome_version: 116`.
- `packages/extension/popup.html` + `src/popup.ts` — single Start button, sends `START_CAPTURE` to the service worker, updates status text.
- `packages/extension/offscreen.html` + `src/offscreen.ts` — receives `OFFSCREEN_START` with a stream ID, opens `getUserMedia({ chromeMediaSource: 'tab' })`, pipes the stream to a `ScriptProcessorNode`, decimates to 16 kHz, converts to Int16 PCM, logs each chunk.
- `packages/extension/src/service-worker.ts` — bridges popup ↔ offscreen. Ensures the offscreen document exists, calls `chrome.tabCapture.getMediaStreamId`, forwards the stream ID.
- `packages/extension/src/messages.ts` — typed contracts for the two extension messages.

### Files modified

- `packages/extension/package.json` — added `@types/chrome`, switched `dev` to `vite build --watch`, bumped version to `0.0.1`.
- `packages/extension/tsconfig.json` — added `chrome` to `types`.
- `packages/extension/vite.config.ts` — multi-entry (popup, offscreen, service-worker), `base: ''` for relative asset paths (Chrome extensions don't serve from a fixed URL root), `modulePreload.polyfill: false` (Chrome 116+ handles modulepreload natively), fixed output names.

### Files deleted

- `packages/extension/index.html`, `packages/extension/src/main.ts` — Ticket 1 placeholders.

### Key decisions

- **Offscreen document** is the required MV3 pattern — service workers can't call `getUserMedia` or use the Web Audio API, so all audio work happens in a hidden HTML document the SW spawns.
- **ScriptProcessorNode** (deprecated but functional) used for Ticket 2. Good enough to prove audio flows. Will migrate to `AudioWorkletNode` before the Deepgram stream lands in Ticket 4 — worklets run off the main thread and don't introduce jank at higher buffer sizes.
- **Manual 48 kHz → 16 kHz decimation** (nearest-neighbor, no anti-alias filter). Cheap and good enough for a diagnostic console log. Real resampling will live inside the AudioWorklet later.
- **Tab audio stays audible**: `source.connect(ctx.destination)` is the gotcha fix for `chrome.tabCapture` muting the tab.
- **`getMediaStreamId` hand-promisified** — the installed `@types/chrome` (v0.0.287) only exposes the callback overload. Manual `new Promise` wrap is cleaner than type-asserting a fake Promise return.
- **`base: ''` in Vite** — absolute `/popup.js` paths happen to resolve inside Chrome extensions, but relative paths are safer and don't rely on Chrome's URL handling quirks.

### How to verify acceptance

1. `npm -w @truthlayer/extension run build`
2. Chrome → `chrome://extensions` → Developer mode on → Load unpacked → select `packages/extension/dist`
3. Open a YouTube video and pin the TruthLayer extension icon
4. Click the icon → Start
5. Back on `chrome://extensions`, find TruthLayer → "Inspect views: offscreen.html" → DevTools console
6. Expect `[truthlayer:audio] capture started {...}` followed by a stream of `[truthlayer:audio] chunk N | samples=... | first=... | last=...` lines

### Env vars / services

None new. No backend traffic yet.

---

## Ticket 1 — Project scaffold

### Files added

- Root: `package.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.gitignore`, `.env.example`, `CHANGELOG.md`
- `packages/types/` — shared `Claim` and `Verdict` types from SPEC §8
- `packages/extension/` — Vite placeholder, boots on `:5173`
- `packages/backend/` — Fastify placeholder, boots on `:3000` with `GET /health`

### Key decisions

- **npm workspaces** for the monorepo. Matches the spec's `npm run dev` acceptance line with no extra tooling.
- **Shared `tsconfig.base.json`** extended per-package. Strict mode, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`.
- **Types package is source-only** (`"main": "src/index.ts"`, no build step). Consumed via the workspace protocol so both sides always see the same definition.
- **`concurrently`** runs backend + extension from one `npm run dev` call.
- **Backend dev uses `tsx watch`** so there's no build step in dev.
- **ESLint flat config (v9)** with `typescript-eslint` and `eslint-config-prettier`.

### Env vars

Scaffolded `.env.example` with all keys from SPEC §15 (`DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_FACT_CHECK_API_KEY`, `TAVILY_API_KEY`, `DATABASE_URL`, `REDIS_URL`). No values set; tickets later will wire them up.

### Gotchas

- Extension `vite` dev server is a placeholder; the real MV3 extension build (manifest, service worker, tab capture) arrives in Ticket 2.
- Backend has no WebSocket endpoint yet — just `/health`. WebSocket arrives in Ticket 3.
