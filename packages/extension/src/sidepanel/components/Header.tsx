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
        <span className="tl-brand-dot" aria-hidden="true" />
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
