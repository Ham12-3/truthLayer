import type { ConnectionState } from '../useEventStream.js';
import { ListeningIndicator } from './ListeningIndicator.js';

export type EmptyStateProps = {
  listening: boolean;
  connection: ConnectionState;
  paused: boolean;
};

export function EmptyState({
  listening,
  connection,
  paused,
}: EmptyStateProps): JSX.Element {
  return (
    <section className="tl-empty" aria-label="Waiting for audio">
      <ListeningIndicator active={listening} />
      <p className="tl-empty-hint">{hint(connection, paused)}</p>
    </section>
  );
}

function hint(connection: ConnectionState, paused: boolean): string {
  if (connection !== 'open') {
    return 'Connecting to the TruthLayer backend…';
  }
  if (paused) {
    return 'Paused. Press Resume to listen again.';
  }
  return 'Open a YouTube tab and press Start in the extension popup.';
}
