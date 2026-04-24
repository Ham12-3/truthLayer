# TruthLayer

Real-time fact-check for live content. See [SPEC.md](./SPEC.md) for the full spec.

## Status

Google Meet calls now work end-to-end: `chrome.tabCapture` picks up remote participants' audio, Deepgram diarisation separates speakers, backend tracks the session roster, and the side panel renders `3 speakers: s0 · s1 · s2` in the transcript meta. Popup detects YouTube / Meet / Tab from the active URL. Tickets 1–14 of 15 done. T15 (Zoom/Teams desktop) is out of scope for v1. See [CHANGELOG.md](./CHANGELOG.md) for per-ticket detail.

**Known gaps** (not blocking v1): the user's own mic is not captured on Meet calls (only remote participants); Deepgram may merge/split speakers on noisy audio.

## Layout

```
packages/
  types/        Shared Claim + Verdict types
  extension/    Chrome extension (Vite + TS; MV3 wiring comes later)
  backend/      Fastify backend (TS)
```

## Dev

```bash
npm install
npm run dev
```

Boots the backend on `:3000` and the extension dev server on `:5173` in parallel.

Copy `.env.example` to `.env.local` and fill values as tickets come online.
