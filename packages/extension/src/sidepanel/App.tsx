import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Claim,
  PanelEvent,
  Settings,
  TranscriptEvent,
  Verdict,
  VerdictSynthesisSource,
} from '@truthlayer/types';
import { useEventStream, type ConnectionState } from './useEventStream.js';
import { useSettings } from './useSettings.js';
import { useTicker } from './time.js';
import { submitReport } from './reportClient.js';
import { Header } from './components/Header.js';
import { TranscriptStrip } from './components/TranscriptStrip.js';
import { EmptyState } from './components/EmptyState.js';
import { Footer } from './components/Footer.js';
import { ClaimList } from './components/ClaimList.js';
import { SettingsDrawer } from './components/SettingsDrawer.js';
import { ErrorState, type ErrorStateKind } from './components/ErrorState.js';
import type { ReportState } from './components/ClaimCard.js';

const FINAL_LINES_KEPT = 6;
const SILENT_AUDIO_MS = 10_000;
const RATE_LIMIT_VISIBLE_MS = 15_000;

export type FinalLine = {
  id: string;
  speaker: string | null;
  text: string;
  at: number;
};

export type ClaimRow = {
  claim: Claim;
  verdict: Verdict | null;
  synthesisedBy: VerdictSynthesisSource | null;
  expanded: boolean;
  firstSeenAt: number;
};

export function App(): JSX.Element {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const [finalLines, setFinalLines] = useState<FinalLine[]>([]);
  const [interim, setInterim] = useState<TranscriptEvent | null>(null);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lastTranscriptAt, setLastTranscriptAt] = useState<number | null>(null);
  const [rateLimitAt, setRateLimitAt] = useState<number | null>(null);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [reportStates, setReportStates] = useState<Record<string, ReportState>>(
    {},
  );

  const { settings, setSetting, loaded: settingsLoaded } = useSettings();

  const handleEvent = useCallback((event: PanelEvent) => {
    // Catch-up: if the panel opened AFTER the audio session started, we
    // missed `session_start`. Every event carries `sessionId`, so we infer
    // from the first one we see.
    const evtSessionId =
      'sessionId' in event ? (event.sessionId as string | undefined) : undefined;
    if (evtSessionId) {
      setSessionId((prev) => prev ?? evtSessionId);
      setSessionStartedAt((prev) => prev ?? event.at);
    }

    switch (event.type) {
      case 'session_start':
        setSessionId(event.sessionId);
        setSessionStartedAt(event.at);
        setFinalLines([]);
        setInterim(null);
        setClaims([]);
        setLastTranscriptAt(null);
        setSpeakers([]);
        break;
      case 'session_end':
        setInterim(null);
        break;
      case 'transcript':
        if (pausedRef.current) return;
        setLastTranscriptAt(event.at);
        if (event.isFinal) {
          setFinalLines((prev) => {
            const next = [
              ...prev,
              {
                id: `${event.at}-${event.speaker ?? 'u'}`,
                speaker: event.speaker,
                text: event.text,
                at: event.at,
              },
            ];
            return next.slice(-FINAL_LINES_KEPT);
          });
          setInterim(null);
        } else {
          setInterim(event);
        }
        break;
      case 'claim':
        if (pausedRef.current) return;
        setClaims((prev) => {
          if (prev.some((r) => r.claim.id === event.claim.id)) return prev;
          const row: ClaimRow = {
            claim: event.claim,
            verdict: null,
            synthesisedBy: null,
            expanded: false,
            firstSeenAt: event.at,
          };
          return [row, ...prev];
        });
        break;
      case 'verdict':
        setClaims((prev) => {
          const i = prev.findIndex(
            (r) => r.claim.id === event.verdict.claimId,
          );
          if (i === -1) return prev;
          const updated = [...prev];
          const existing = updated[i];
          if (!existing) return prev;
          updated[i] = {
            ...existing,
            verdict: event.verdict,
            synthesisedBy: event.synthesisedBy,
          };
          return updated;
        });
        break;
      case 'rate_limit':
        setRateLimitAt(event.at);
        break;
      case 'speaker_map':
        setSpeakers(event.speakers);
        break;
    }
  }, []);

  const { connection, nextRetryAt, retryAttempt, send } =
    useEventStream(handleEvent);

  // Re-render every 500 ms so the reconnect countdown + silent-audio timer
  // stay accurate without each error-state component owning its own interval.
  useTicker(500);
  const now = Date.now();

  // Mirror runtime settings to the backend on load, change, or reconnect.
  useEffect(() => {
    if (!settingsLoaded) return;
    send({ type: 'set_sensitivity', threshold: settings.sensitivity });
    send({
      type: 'set_preferred_sources',
      mode: settings.preferredSources,
    });
  }, [
    settingsLoaded,
    settings.sensitivity,
    settings.preferredSources,
    connection,
    send,
  ]);

  const sessionActive = sessionId !== null;
  const listening = sessionActive && !paused && connection === 'open';
  const hasAnyTranscript = finalLines.length > 0 || interim !== null;
  const hasClaims = claims.length > 0;
  const showTranscript = settings.showTranscript;

  const effectiveFinalLines = settings.diariseSpeakers
    ? finalLines
    : finalLines.map((l) => ({ ...l, speaker: null }));
  const effectiveInterim =
    interim && !settings.diariseSpeakers
      ? { ...interim, speaker: null }
      : interim;
  const effectiveClaims = settings.diariseSpeakers
    ? claims
    : claims.map((r) => ({ ...r, claim: { ...r.claim, speaker: null } }));

  const toggleExpand = useCallback((id: string) => {
    setClaims((prev) =>
      prev.map((r) =>
        r.claim.id === id ? { ...r, expanded: !r.expanded } : r,
      ),
    );
  }, []);

  const reportVerdict = useCallback(
    async (id: string) => {
      const row = claims.find((r) => r.claim.id === id);
      if (!row?.verdict) return;
      setReportStates((prev) => ({ ...prev, [id]: { kind: 'sending' } }));
      const res = await submitReport(id, row.verdict, null, sessionId);
      if (res.ok) {
        setReportStates((prev) => ({
          ...prev,
          [id]: { kind: 'success', reportId: res.reportId },
        }));
      } else {
        setReportStates((prev) => ({
          ...prev,
          [id]: { kind: 'error', message: res.error },
        }));
      }
    },
    [claims, sessionId],
  );

  const clearHistory = useCallback(() => {
    setClaims([]);
    setFinalLines([]);
    setInterim(null);
    setReportStates({});
  }, []);

  const exportClaims = useCallback(() => {
    if (claims.length === 0) return;
    downloadJson(claims, settings);
  }, [claims, settings]);

  // Derive which error state (if any) should take over the main view.
  const errorState = computeErrorState({
    connection,
    sessionActive,
    paused,
    sessionStartedAt,
    lastTranscriptAt,
    rateLimitAt,
    now,
  });

  return (
    <div className="tl-panel">
      <Header
        paused={paused}
        onTogglePause={() => setPaused((p) => !p)}
        connection={connection}
      />
      {showTranscript &&
        (hasAnyTranscript ? (
          <TranscriptStrip
            lines={effectiveFinalLines}
            interim={effectiveInterim}
            listening={listening}
            speakers={settings.diariseSpeakers ? speakers : []}
          />
        ) : (
          <EmptyState
            listening={listening}
            connection={connection}
            paused={paused}
          />
        ))}
      {!showTranscript && !hasClaims && errorState === null && (
        <EmptyState
          listening={listening}
          connection={connection}
          paused={paused}
        />
      )}
      <div className="tl-main">
        {errorState !== null ? (
          <ErrorState
            kind={errorState}
            retryAt={errorState === 'backend_offline' ? nextRetryAt : null}
            now={now}
          />
        ) : hasClaims ? (
          <ClaimList
            rows={effectiveClaims}
            reportStates={reportStates}
            onToggle={toggleExpand}
            onReport={reportVerdict}
          />
        ) : (
          <p className="tl-placeholder">
            Claims will appear here as they are spoken.
          </p>
        )}
      </div>
      <Footer onOpenSettings={() => setSettingsOpen(true)} />
      {settingsOpen && (
        <SettingsDrawer
          settings={settings}
          onChange={setSetting}
          onClose={() => setSettingsOpen(false)}
          onClearHistory={clearHistory}
          onExport={exportClaims}
          canExport={claims.length > 0}
        />
      )}
      {connection === 'closed' && retryAttempt > 0 && (
        // Invisible a11y region so screen readers hear the reconnect state
        // even when the main view is showing cards (i.e. offline after a
        // brief mid-session drop).
        <span className="tl-sr-only" role="status" aria-live="polite">
          Connection lost. Retrying.
        </span>
      )}
    </div>
  );
}

export type { ConnectionState };

function computeErrorState(args: {
  connection: ConnectionState;
  sessionActive: boolean;
  paused: boolean;
  sessionStartedAt: number | null;
  lastTranscriptAt: number | null;
  rateLimitAt: number | null;
  now: number;
}): ErrorStateKind | null {
  // Priority: offline > rate_limited > no_audio > none.
  // Offline only overrides the main view after the initial connect succeeded
  // at least once — `retryAttempt>0` would also work, but this keeps the
  // very first load on the EmptyState path.
  if (args.connection === 'closed') return 'backend_offline';
  if (
    args.rateLimitAt !== null &&
    args.now - args.rateLimitAt < RATE_LIMIT_VISIBLE_MS
  ) {
    return 'rate_limited';
  }
  if (
    args.sessionActive &&
    !args.paused &&
    args.sessionStartedAt !== null &&
    args.lastTranscriptAt === null &&
    args.now - args.sessionStartedAt > SILENT_AUDIO_MS
  ) {
    return 'no_audio';
  }
  return null;
}

function downloadJson(claims: ClaimRow[], settings: Settings): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    settings,
    claims: claims.map((r) => ({
      claim: r.claim,
      verdict: r.verdict,
      synthesisedBy: r.synthesisedBy,
      firstSeenAt: r.firstSeenAt,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `truthlayer-claims-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
