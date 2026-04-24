import type { ClaimRow } from '../App.js';
import { formatRelative } from '../time.js';
import { VerdictBadge } from './VerdictBadge.js';
import { SourceChip } from './SourceChip.js';

export type ReportState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'success'; reportId: string }
  | { kind: 'error'; message: string };

export type ClaimCardProps = {
  row: ClaimRow;
  now: number;
  reportState: ReportState;
  onToggle: (id: string) => void;
  onReport: (id: string) => void;
};

const UNVERIFIABLE_NOTE = 'Not enough evidence from primary sources.';

function reportButtonLabel(state: ReportState): string {
  switch (state.kind) {
    case 'sending':
      return 'Reporting…';
    case 'success':
      return 'Reported';
    case 'error':
      return 'Retry report';
    case 'idle':
      return 'Report this verdict';
  }
}

export function ClaimCard({
  row,
  now,
  reportState,
  onToggle,
  onReport,
}: ClaimCardProps): JSX.Element {
  const { claim, verdict, expanded } = row;
  const label = verdict?.verdict ?? 'pending';
  const hasMissingContext = Boolean(verdict?.missingContext);

  return (
    <article
      className={`tl-card tl-card-${label}${hasMissingContext ? ' tl-card-missing-context' : ''}${
        expanded ? ' tl-card-expanded' : ''
      }`}
    >
      <button
        type="button"
        className="tl-card-head"
        onClick={() => onToggle(claim.id)}
        aria-expanded={expanded}
      >
        <div className="tl-card-meta">
          <span className="tl-card-accent-dot" aria-hidden="true" />
          <span className="tl-card-time">{formatRelative(row.firstSeenAt, now)}</span>
          {claim.speaker && (
            <span className="tl-card-speaker">{claim.speaker}</span>
          )}
        </div>
        <span className="tl-card-arrow" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
      </button>

      <blockquote className="tl-card-claim">
        &ldquo;{claim.rawSentence}&rdquo;
      </blockquote>

      <div className="tl-card-verdict-row">
        <VerdictBadge label={label} confidence={verdict?.confidence} />
        {hasMissingContext && (
          <span className="tl-card-context-pill">context needed</span>
        )}
      </div>

      {verdict?.oneLineJustification && !expanded && (
        <p className="tl-card-justification">{verdict.oneLineJustification}</p>
      )}

      {!verdict && (
        <p className="tl-card-pending">Checking primary sources…</p>
      )}

      {verdict && verdict.verdict === 'unverifiable' && !expanded && (
        <p className="tl-card-unverifiable">{UNVERIFIABLE_NOTE}</p>
      )}

      {verdict && verdict.sources.length > 0 && !expanded && (
        <div className="tl-card-chips">
          {verdict.sources.slice(0, 3).map((s) => (
            <SourceChip key={s.url} source={s} />
          ))}
          {verdict.sources.length > 3 && (
            <span className="tl-chip-more">+{verdict.sources.length - 3}</span>
          )}
        </div>
      )}

      {expanded && verdict && (
        <div className="tl-card-expanded-body">
          {verdict.oneLineJustification && (
            <p className="tl-card-justification">{verdict.oneLineJustification}</p>
          )}

          {verdict.reasoningBullets.length > 0 && (
            <section className="tl-card-section">
              <h3 className="tl-card-section-title">Why this verdict</h3>
              <ul className="tl-card-bullets">
                {verdict.reasoningBullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </section>
          )}

          {verdict.sources.length > 0 && (
            <section className="tl-card-section">
              <h3 className="tl-card-section-title">Sources</h3>
              <ul className="tl-card-sources">
                {verdict.sources.map((s) => (
                  <li key={s.url} className="tl-card-source">
                    <SourceChip source={s} expanded />
                    {s.snippet && (
                      <p className="tl-card-source-snippet">{s.snippet}</p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {verdict.missingContext && (
            <section className="tl-card-section">
              <h3 className="tl-card-section-title">Missing context</h3>
              <p className="tl-card-section-body">{verdict.missingContext}</p>
            </section>
          )}

          {verdict.caveats && (
            <section className="tl-card-section">
              <h3 className="tl-card-section-title">Caveats</h3>
              <p className="tl-card-section-body">{verdict.caveats}</p>
            </section>
          )}

          <div className="tl-card-report-row">
            <button
              type="button"
              className="tl-card-report"
              disabled={reportState.kind === 'sending' || reportState.kind === 'success'}
              onClick={(e) => {
                e.stopPropagation();
                onReport(claim.id);
              }}
            >
              {reportButtonLabel(reportState)}
            </button>
            {reportState.kind === 'error' && (
              <span className="tl-card-report-error" title={reportState.message}>
                couldn&rsquo;t send
              </span>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
