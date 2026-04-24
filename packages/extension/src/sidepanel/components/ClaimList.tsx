import type { ClaimRow } from '../App.js';
import { useTicker } from '../time.js';
import { ClaimCard, type ReportState } from './ClaimCard.js';

export type ClaimListProps = {
  rows: ClaimRow[];
  reportStates: Record<string, ReportState>;
  onToggle: (id: string) => void;
  onReport: (id: string) => void;
};

const IDLE_REPORT_STATE: ReportState = { kind: 'idle' };

export function ClaimList({
  rows,
  reportStates,
  onToggle,
  onReport,
}: ClaimListProps): JSX.Element {
  useTicker(30_000);
  const now = Date.now();

  return (
    <div className="tl-claim-list">
      {rows.map((row) => (
        <ClaimCard
          key={row.claim.id}
          row={row}
          now={now}
          reportState={reportStates[row.claim.id] ?? IDLE_REPORT_STATE}
          onToggle={onToggle}
          onReport={onReport}
        />
      ))}
      <div className="tl-claim-list-end">
        <button type="button" className="tl-footer-link" disabled>
          No earlier claims
        </button>
      </div>
    </div>
  );
}
