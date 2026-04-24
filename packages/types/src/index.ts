export type ClaimType =
  | 'statistic'
  | 'historical'
  | 'attribution'
  | 'scientific'
  | 'other';

export type Claim = {
  id: string;
  sessionId: string;
  speaker: string | null;
  spokenAt: number;
  rawSentence: string;
  normalisedClaim: string;
  claimType: ClaimType;
  checkWorthiness: number;
};

export type VerdictLabel =
  | 'true'
  | 'mostly_true'
  | 'mixed'
  | 'mostly_false'
  | 'false'
  | 'unverifiable';

export type SourceTier = 'primary' | 'fact_checker' | 'news' | 'other';

export type VerdictSource = {
  url: string;
  publisher: string;
  title: string;
  publishedAt: string | null;
  snippet: string;
  tier: SourceTier;
};

export type Verdict = {
  claimId: string;
  verdict: VerdictLabel;
  confidence: number;
  oneLineJustification: string;
  reasoningBullets: string[];
  sources: VerdictSource[];
  missingContext: string | null;
  caveats: string | null;
  synthesisedAt: number;
};

// ---------------------------------------------------------------------------
// Panel events — wire format between backend broadcast and side-panel client.
// Keep this union narrow and versioned by `type`. Claim + Verdict events come
// in with Ticket 10.
// ---------------------------------------------------------------------------

export type TranscriptEvent = {
  type: 'transcript';
  sessionId: string;
  isFinal: boolean;
  speaker: string | null;
  text: string;
  at: number;
};

export type SessionStartEvent = {
  type: 'session_start';
  sessionId: string;
  at: number;
};

export type SessionEndEvent = {
  type: 'session_end';
  sessionId: string;
  reason: string;
  at: number;
};

export type ClaimEvent = {
  type: 'claim';
  sessionId: string;
  claim: Claim;
  at: number;
};

export type VerdictSynthesisSource = 'factcheck' | 'sonnet';

export type VerdictEvent = {
  type: 'verdict';
  sessionId: string;
  verdict: Verdict;
  synthesisedBy: VerdictSynthesisSource;
  at: number;
};

export type RateLimitEvent = {
  type: 'rate_limit';
  sessionId: string;
  /** Limit in claims/minute at the moment the drop happened. */
  perMinute: number;
  /** Current count in the rolling window. */
  current: number;
  /** Claim id that was dropped (still broadcast as `claim` event moments earlier). */
  claimId: string;
  at: number;
};

export type SpeakerMapEvent = {
  type: 'speaker_map';
  sessionId: string;
  /**
   * Unique speaker labels seen in the session so far, in first-seen order
   * (e.g. ["s0", "s1", "s2"]). Rebroadcast each time a new label appears.
   */
  speakers: string[];
  at: number;
};

export type PanelEvent =
  | TranscriptEvent
  | SessionStartEvent
  | SessionEndEvent
  | ClaimEvent
  | VerdictEvent
  | RateLimitEvent
  | SpeakerMapEvent;

// ---------------------------------------------------------------------------
// Report this verdict — HTTP contract for the POST /reports endpoint.
// ---------------------------------------------------------------------------

export type ReportRequest = {
  claimId: string;
  verdict: Verdict;
  reason?: string | null;
  sessionId?: string | null;
};

export type ReportResponse =
  | { ok: true; reportId: string }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Settings — a single shape shared by the side panel (persisted in
// chrome.storage.local) and the backend (runtime-mutable, updated via
// PanelControlMessage). Each setting has a sensible default that makes the
// product work even with no prior user state.
// ---------------------------------------------------------------------------

export type PreferredSources =
  | 'primary_only'
  | 'primary_plus_fact_checkers'
  | 'all';

export type Settings = {
  /** Check-worthiness threshold for claim classification (0–100). Lower = more cards. */
  sensitivity: number;
  /** Show the live transcript strip at the top of the panel. */
  showTranscript: boolean;
  /** Render per-line / per-card speaker labels (s0 / s1 / …). */
  diariseSpeakers: boolean;
  /** Reserved for Google Meet — drop incoming transcripts when the local mic hears the user. */
  pauseWhenSpeaking: boolean;
  /** Which retriever tiers Sonnet is allowed to synthesise from. */
  preferredSources: PreferredSources;
};

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 60,
  showTranscript: true,
  diariseSpeakers: true,
  pauseWhenSpeaking: false,
  preferredSources: 'all',
};

export type SetSensitivityMessage = {
  type: 'set_sensitivity';
  /** New threshold in [0, 100]. */
  threshold: number;
};

export type SetPreferredSourcesMessage = {
  type: 'set_preferred_sources';
  mode: PreferredSources;
};

export type PanelControlMessage =
  | SetSensitivityMessage
  | SetPreferredSourcesMessage;
