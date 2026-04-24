import type { VerdictLabel } from '@truthlayer/types';

export type VerdictBadgeProps = {
  label: VerdictLabel | 'pending';
  confidence?: number;
};

const LABELS: Record<VerdictLabel | 'pending', string> = {
  true: 'True',
  mostly_true: 'Mostly True',
  mixed: 'Mixed',
  mostly_false: 'Mostly False',
  false: 'False',
  unverifiable: 'Unverifiable',
  pending: 'Checking…',
};

export function VerdictBadge({
  label,
  confidence,
}: VerdictBadgeProps): JSX.Element {
  return (
    <span
      className={`tl-badge tl-badge-${label}`}
      aria-label={`Verdict: ${LABELS[label]}`}
    >
      <span className="tl-badge-label">{LABELS[label]}</span>
      {typeof confidence === 'number' && label !== 'pending' && (
        <span className="tl-badge-conf">{confidence}</span>
      )}
    </span>
  );
}
