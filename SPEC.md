# TruthLayer - Real-Time Fact-Check for Live Content

A spec for building a real-time fact-checking tool that listens to any audio source (YouTube, Google Meet, Zoom, livestreams) and surfaces verdicts, sources, and missing context in a side panel as people speak.

Owner: Abdulhamid Sonaike
Status: Pre-build, spec phase
Last updated: April 2026

---

## 1. What we are building

TruthLayer is a Chrome extension plus a backend service. When you watch a YouTube video or sit in a Google Meet call, it listens to the audio, transcribes it, detects factual claims as they are spoken, checks them against primary sources and fact-checker databases, and shows you a side panel with verdicts in near real time.

The user does nothing except open the extension. Verdicts appear as cards. Each card shows the claim, who said it, the verdict, and clickable sources.

Target end-to-end latency from spoken claim to visible verdict: 4-8 seconds.

## 2. Who it is for

Primary users:
1. People who watch long-form podcasts and want to catch misleading claims
2. Journalists and researchers running background verification on interviews
3. Debate enthusiasts and sceptics who want receipts in real time
4. Meeting participants who want a silent co-pilot checking claims made in calls

## 3. Product principles

1. Quiet by default. No sounds, no flashes, no autoplay. This runs in meetings.
2. Cite everything. Never assert a verdict without a linked source.
3. Show dissent. If sources disagree, say so. Do not force a binary.
4. Fail honestly. If evidence is thin, the verdict is `unverifiable`, not a guess.
5. Speed matters, accuracy matters more. 8 seconds with receipts beats 2 seconds with a hallucination.

---

## 4. Phase 0: Design in Pencil.dev

Before any code gets written, the whole product gets designed as a clickable wireframe in Pencil.dev. No code, no styling decisions, just flow and layout.

### 4.1 What to design in Pencil

Design these screens, in this order:

1. **Extension popup** (the small window that opens when you click the extension icon in Chrome)
2. **Side panel empty state** (what it looks like before any claims have been detected)
3. **Side panel with live transcript** (transcript streaming in, no claims yet)
4. **Side panel with claim cards** (the main view, showing 3 to 5 example verdict cards)
5. **Expanded claim card** (what happens when you click a card to see full reasoning and sources)
6. **Settings panel** (toggle sensitivity, pause, clear history, export)
7. **Error states** (no audio detected, backend offline, rate limited)

### 4.2 Design prompt to paste into Pencil.dev

Copy the block below and use it as your brief when designing in Pencil. It covers every screen TruthLayer needs.

```
I am designing a Chrome extension called TruthLayer. It is a real-time fact-checker 
that runs in a side panel while you watch YouTube or sit in a Google Meet call. 
Design the following screens as low-fidelity wireframes. Use greyscale, no brand 
colours yet. Keep it calm and dense with information, not playful.

Screen 1: Extension popup
A 320px wide popup that appears when the user clicks the TruthLayer icon in 
Chrome's toolbar. It shows:
- App name at the top
- A big toggle switch labelled "Listening" (on or off)
- Current audio source detected (example, "YouTube tab" or "Google Meet")
- A small status line (example, "Connected, 3 claims checked")
- A button "Open side panel"
- A small settings gear in the corner

Screen 2: Side panel empty state
A 400px wide panel pinned to the right side of the browser. Before any claims 
are detected it shows:
- Header with app name and a pause or play button
- A subtle animation or indicator showing "Listening..."
- A placeholder message: "Claims will appear here as they are spoken"
- A footer with link to settings and link to history

Screen 3: Side panel with live transcript
Same panel, now showing:
- Header unchanged
- A thin strip near the top showing the last 2 or 3 lines of live transcript, 
  greyed out, scrolling
- Still no claim cards yet, but the "Listening..." indicator is now active
- Optional: a small speaker label next to each transcript line

Screen 4: Side panel with claim cards (main view)
This is the core screen. Show:
- Header at the top
- Live transcript strip below the header (thin, scrolling, low contrast)
- A vertical stack of claim cards below the transcript. Design 4 example cards:

Card 1 (verdict: false)
- Timestamp "2 min ago"
- Speaker label "Host"
- The claim in quotes, one or two lines
- A verdict badge reading "False"
- 2 source chips with publisher name and favicon
- An expand arrow on the right

Card 2 (verdict: mostly true)
- Same structure, different verdict colour or pattern
- 3 source chips

Card 3 (verdict: missing context)
- Same structure
- A small icon indicating "context needed"
- 2 source chips plus a highlighted "missing context" line

Card 4 (verdict: unverifiable)
- Same structure
- Muted appearance
- Message: "Not enough evidence from primary sources"

At the bottom of the stack, a "Load earlier claims" button.

Screen 5: Expanded claim card
When a user clicks a card, it expands inline. Show:
- The full claim
- The verdict with one-sentence justification
- A "Why this verdict" section with 2 to 4 bullet points of reasoning
- A "Sources" section listing each source with publisher, date, and a snippet
- A "Missing context" section, if relevant
- A "Report this verdict" link at the bottom
- A collapse arrow

Screen 6: Settings panel
Opens as a full-height drawer inside the side panel. Shows:
- Sensitivity slider: "Only high-confidence claims" to "Flag everything"
- Toggle: "Show live transcript"
- Toggle: "Diarise speakers (label who said what)"
- Toggle: "Pause when I speak (for meetings)"
- Dropdown: "Preferred sources" (Gov only, Gov plus fact-checkers, All sources)
- Button: "Clear claim history"
- Button: "Export claims as JSON"

Screen 7: Error states
Design three small states that replace the main view when needed:
- No audio: "No audio detected on this tab. Try playing a video or joining a call."
- Backend offline: "Connection lost. Retrying..."
- Rate limited: "Too many claims in a short window. Slowing down to stay accurate."

Make every screen feel like a reading tool, not a game. Dense text, clear 
hierarchy, no decorative elements. I want it to look like a research assistant 
sitting quietly in the corner.
```

### 4.3 Design deliverable

Export the finished Pencil file as a PDF and save it to the project as `design/truthlayer-wireframes.pdf`. This is the reference every development ticket refers back to.

Only move to Phase 1 after all 7 screens are wireframed and you are happy with the flow.

---

## 5. Architecture

Three pieces that talk to each other.

```
+------------------+     WebSocket (audio)     +------------------+
| Chrome Extension | ------------------------> |  Backend server  |
|                  |                           |                  |
| - Tab audio cap  |     WebSocket (verdicts)  | - Transcription  |
| - Side panel UI  | <------------------------ | - Claim detect   |
| - Settings       |                           | - Retrieval      |
+------------------+                           | - Verdict synth  |
                                               +------------------+
                                                        |
                                    +-------------------+-------------------+
                                    |                   |                   |
                             +-------------+    +---------------+    +---------------+
                             |  Deepgram   |    | Claude Haiku  |    |   Tavily or   |
                             | (transcribe)|    | (classify)    |    |     Exa       |
                             |             |    | Claude Sonnet |    | (web search)  |
                             |             |    | (synthesise)  |    |               |
                             +-------------+    +---------------+    +---------------+
                                                        |
                                                +---------------+
                                                |  Postgres +   |
                                                |     Redis     |
                                                | (cache, log)  |
                                                +---------------+
```

## 6. Tech stack

Frontend (Chrome extension):
- Manifest V3
- TypeScript
- React for the side panel
- Tailwind for styling
- Vite for bundling

Backend:
- Node.js on Cloudflare Workers (or a small Fastify service if Workers latency is an issue)
- WebSocket via `ws` or Cloudflare Durable Objects
- Postgres (Neon) for claim history
- Redis (Upstash) for hot claim cache

External services:
- Deepgram Nova-3 for streaming transcription with diarisation
- Claude Haiku for claim classification (cheap, fast)
- Claude Sonnet for verdict synthesis (better reasoning)
- Google Fact Check Tools API for existing ClaimReview lookups
- Tavily or Exa for general web retrieval
- Direct fetches to known primary sources (ONS, gov.uk, CDC, Eurostat, etc.)

## 7. Data flow (the core loop)

1. User opens YouTube or Google Meet. Extension detects audio on the tab.
2. User toggles TruthLayer on. Extension starts capturing tab audio as 16kHz PCM.
3. Audio streams over WebSocket to the backend.
4. Backend forwards audio to Deepgram. Deepgram returns interim and final transcripts with speaker labels.
5. Interim transcripts stream back to the side panel for the live transcript strip.
6. For each finalised sentence, the backend batches every 2 to 3 seconds and sends the batch to Claude Haiku with a check-worthiness prompt.
7. Sentences scoring above the threshold become "detected claims".
8. For each claim:
   a. Check the Redis cache. If the same or near-identical claim has a verdict less than 24 hours old, return it.
   b. Call Google Fact Check Tools API. If a ClaimReview exists, surface it immediately.
   c. Otherwise, fan out 3 to 5 parallel retrieval calls across primary sources and Tavily.
   d. Pass the claim plus retrieved passages to Claude Sonnet for verdict synthesis.
   e. Claude Sonnet returns a structured verdict as JSON.
9. Verdict streams over WebSocket to the side panel, which renders a new card.
10. Claim and verdict get logged to Postgres for history and review.

## 8. Key data structures

```ts
type Claim = {
  id: string
  sessionId: string
  speaker: string | null
  spokenAt: number // unix ms
  rawSentence: string
  normalisedClaim: string
  claimType: 'statistic' | 'historical' | 'attribution' | 'scientific' | 'other'
  checkWorthiness: number // 0 to 100
}

type Verdict = {
  claimId: string
  verdict: 'true' | 'mostly_true' | 'mixed' | 'mostly_false' | 'false' | 'unverifiable'
  confidence: number // 0 to 100
  oneLineJustification: string
  reasoningBullets: string[]
  sources: Array<{
    url: string
    publisher: string
    title: string
    publishedAt: string | null
    snippet: string
    tier: 'primary' | 'fact_checker' | 'news' | 'other'
  }>
  missingContext: string | null
  caveats: string | null
  synthesisedAt: number
}
```

## 9. Prompts

### 9.1 Claim classification (Claude Haiku)

```
You are a check-worthiness classifier. For each sentence, decide if it is a 
factual claim worth verifying.

A check-worthy claim is:
- Factual (not opinion, not hypothetical, not a joke)
- Verifiable (specific enough to look up)
- Consequential (a listener could be misled)

Skip:
- Opinions ("I think X is great")
- Hyperbole ("everyone loves this")
- Predictions ("X will happen")
- Personal experiences ("when I was a kid")
- Rhetorical questions
- Jokes and sarcasm

For each sentence, return JSON:
{
  "is_claim": boolean,
  "claim_type": "statistic" | "historical" | "attribution" | "scientific" | "other",
  "check_worthiness": number (0 to 100),
  "extracted_claim": string (normalised, searchable version)
}

Input sentences:
[...]
```

### 9.2 Verdict synthesis (Claude Sonnet)

```
You are a careful fact-check analyst. You are given a claim and a set of 
retrieved passages from primary sources, fact-checkers, and news outlets.

Your job:
1. Decide if the evidence supports, contradicts, or partially supports the claim.
2. Base your verdict ONLY on the provided passages. Do not use your own knowledge.
3. If the evidence is thin, weak, or contradictory, return "unverifiable".
4. Always cite specific sources from the input. Never invent a source.
5. Note any missing context that a listener would need to understand the claim fairly.

Return JSON matching this schema:
{
  "verdict": "true" | "mostly_true" | "mixed" | "mostly_false" | "false" | "unverifiable",
  "confidence": number (0 to 100),
  "one_line_justification": string,
  "reasoning_bullets": string[] (2 to 4 items),
  "sources": [...] (must match input source indices),
  "missing_context": string or null,
  "caveats": string or null
}

Claim: "..."
Retrieved passages:
[1] publisher, date, url, text
[2] ...
```

---

## 10. Development tickets

Each ticket is a single focused unit of work. Do them in order. Do not start a ticket until the previous one is tested and working.

### Ticket 1: Project scaffold
Set up the monorepo with two packages: `extension` and `backend`. Wire up TypeScript, ESLint, Prettier. Add a shared `types` package for Claim and Verdict. No features yet. Just the skeleton.

Acceptance: `npm run dev` boots both packages without errors.

### Ticket 2: Tab audio capture in the extension
Build a Manifest V3 Chrome extension with a popup and a service worker. The popup has a single "Start" button. When pressed, the extension captures the active tab's audio using `chrome.tabCapture` and streams 16kHz PCM chunks to the browser console. No backend yet.

Acceptance: open a YouTube video, click Start, see audio chunks logged in the extension console.

### Ticket 3: WebSocket audio stream to backend
Stand up a Fastify backend with a WebSocket endpoint at `/audio`. The extension connects and streams PCM chunks. The backend writes the chunks to a local file for verification. No transcription yet.

Acceptance: stream 30 seconds of audio from a YouTube video, confirm the saved WAV file plays back correctly.

### Ticket 4: Deepgram streaming transcription
Backend forwards the incoming audio stream to Deepgram Nova-3 with diarisation enabled. Logs interim and final transcripts to the console. No claim detection yet.

Acceptance: speak into a YouTube video, see the transcript printed in the backend console with speaker labels.

### Ticket 5: Claim classification
On each finalised sentence, batch every 2.5 seconds and send to Claude Haiku with the classification prompt. Log sentences that score above 60 with "CLAIM DETECTED: ...". Still no retrieval.

Acceptance: watch a news clip, see only factual claims get flagged, not opinions or jokes.

### Ticket 6: Google Fact Check Tools lookup
For each detected claim, query the Google Fact Check Tools API. If a ClaimReview exists, log the existing verdict with source. This alone handles a surprising fraction of political claims.

Acceptance: claims that have been fact-checked before by PolitiFact, FullFact, or Snopes surface existing verdicts in under 2 seconds.

### Ticket 7: Web retrieval
For claims with no existing ClaimReview, fire 3 to 5 parallel calls to Tavily and to a small list of primary source domains. Return the top passages. Log the retrieved passages per claim.

Acceptance: for a claim about UK inflation, retrieved passages include at least one result from ons.gov.uk or a major UK news outlet.

### Ticket 8: Verdict synthesis
Pass claim plus retrieved passages to Claude Sonnet using the verdict synthesis prompt. Parse the JSON response. Log the structured verdict.

Acceptance: for 10 sample claims, 8 produce a valid JSON verdict with correct source citations, and "unverifiable" is returned when evidence is thin.

### Ticket 9: Side panel UI (empty and transcript states)
Build the side panel in React following screens 2 and 3 from the Pencil wireframes. Connects to the backend over a second WebSocket. Renders the live transcript strip and empty state. No claim cards yet.

Acceptance: opening the side panel on a YouTube tab shows the live transcript streaming in.

### Ticket 10: Claim cards
Implement screens 4 and 5 from the Pencil wireframes. Render claim cards as verdicts arrive. Support expanding a card for full reasoning and sources.

Acceptance: playing a debate clip fills the side panel with verdict cards in near real time.

### Ticket 11: Settings panel
Implement screen 6. Persist settings in `chrome.storage.local`. Sensitivity slider adjusts the check-worthiness threshold on the backend via a WebSocket message.

Acceptance: dragging sensitivity down reduces the number of cards that appear per minute.

### Ticket 12: Caching and rate limiting
Add Redis caching for claim lookups (24 hour TTL). Add basic rate limiting per session. Log cache hit ratio.

Acceptance: replaying the same clip twice shows near-instant verdicts the second time.

### Ticket 13: Error states and polish
Implement screen 7. Add reconnect logic to the WebSocket. Add "Report this verdict" flow that writes to Postgres. Final design pass on spacing, contrast, and typography.

Acceptance: killing the backend mid-session shows the "Connection lost" state, and restarting it reconnects automatically.

### Ticket 14: Google Meet audio capture
Extend tab audio capture to Google Meet tabs. Handle the case where multiple participants speak. Rely on Deepgram diarisation for speaker labels.

Acceptance: in a Google Meet call with 3 people, claims get attributed to different speaker labels.

### Ticket 15 and beyond
Zoom and Teams desktop support via a separate Electron app with a virtual audio device. Out of scope for v1. Revisit after v1 ships.

---

## 11. How to work with Claude Code on this project

1. At the start of every new Claude Code session, run:
   `Read SPEC.md and CHANGELOG.md. Summarise in your own words where the project is and what ticket we are on. Do not write code yet.`
2. Work on one ticket at a time. Name the ticket in the first message.
3. Always ask Claude Code to plan before it writes. "List the files you will create or change, and the key APIs, before writing any code."
4. After each ticket, update `CHANGELOG.md` with:
   - Ticket number and name
   - Files changed
   - Key decisions or gotchas
   - New environment variables or services added
5. If a ticket gets messy or drifts, stop. Reset. Break the ticket into two smaller tickets in the spec.

## 12. Out of scope for v1

- Mobile apps
- Zoom and Teams desktop support (virtual audio device)
- Multi-language support beyond English
- A hosted web version (extension only for now)
- Non-English fact-checkers
- Video overlay (side panel only)
- Team or shared sessions

## 13. Legal and ethical guardrails

- Verdicts are framed as "according to [source]", never as declarations from TruthLayer
- Transcripts are ephemeral by default, not stored beyond the session unless the user opts in
- In calls, TruthLayer assists the local user. It does not record or redistribute the call.
- Users can report any verdict. Reports are reviewed weekly.
- Consent laws vary by region. EU launch requires a separate legal review.
- No claims about private individuals get auto-published anywhere. Verdicts exist only in the user's own panel.

## 14. Success criteria for v1

v1 ships when:
- The extension works on YouTube and Google Meet
- Average claim-to-verdict latency is under 8 seconds on good network
- 80% of detected claims are genuinely check-worthy (not noise)
- 90% of verdicts cite at least 2 sources
- The side panel renders without breaking in a one-hour session
- At least 20 friendly users have run it against real videos and reported their experience

## 15. Environment variables

```
DEEPGRAM_API_KEY=
ANTHROPIC_API_KEY=
GOOGLE_FACT_CHECK_API_KEY=
TAVILY_API_KEY=
DATABASE_URL=
REDIS_URL=
```

Store these in `.env.local` for local dev. Never commit them.
