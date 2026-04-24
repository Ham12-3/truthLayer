import type { ConnectionState } from '../useEventStream.js';

export type HeaderProps = {
  paused: boolean;
  onTogglePause: () => void;
  connection: ConnectionState;
};

export function Header({
  paused,
  onTogglePause,
  connection,
}: HeaderProps): JSX.Element {
  return (
    <header className="tl-header">
      <div className="tl-brand">
        <svg
          className="tl-brand-mark"
          viewBox="0 0 20 20"
          aria-hidden="true"
          focusable="false"
        >
          {/* Semantic mark: a plumb line dropped through a horizontal
              reference — "truth measured against ground truth". Stays
              legible at favicon scale; paired with the Plex Serif wordmark. */}
          <rect x="2" y="9" width="16" height="2" rx="1" />
          <circle cx="10" cy="10" r="4" fill="none" strokeWidth="2" />
          <line
            x1="10"
            y1="2"
            x2="10"
            y2="18"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <span className="tl-brand-name">TruthLayer</span>
      </div>
      <div className="tl-header-controls">
        <span
          className={`tl-conn tl-conn-${connection}`}
          title={`Connection: ${connection}`}
        >
          {connectionLabel(connection)}
        </span>
        <button
          type="button"
          className="tl-pause"
          onClick={onTogglePause}
          aria-pressed={paused}
          title={paused ? 'Resume' : 'Pause'}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
      </div>
    </header>
  );
}

function connectionLabel(c: ConnectionState): string {
  if (c === 'open') return 'live';
  if (c === 'connecting') return 'connecting…';
  return 'offline';
}
