export type ErrorStateKind = 'backend_offline' | 'no_audio' | 'rate_limited';

export type ErrorStateProps = {
  kind: ErrorStateKind;
  /** For backend_offline: absolute timestamp of the next reconnect attempt. */
  retryAt?: number | null;
  /** For backend_offline: useTicker value — callers pass so we share one interval. */
  now?: number;
};

export function ErrorState({ kind, retryAt, now }: ErrorStateProps): JSX.Element {
  const { title, body, muted } = messageFor(kind, retryAt, now ?? Date.now());
  return (
    <section
      className={`tl-error tl-error-${kind}`}
      role="alert"
      aria-live="polite"
    >
      <div className="tl-error-icon" aria-hidden="true">
        {iconFor(kind)}
      </div>
      <h3 className="tl-error-title">{title}</h3>
      <p className="tl-error-body">{body}</p>
      {muted && <p className="tl-error-muted">{muted}</p>}
    </section>
  );
}

function messageFor(
  kind: ErrorStateKind,
  retryAt: number | null | undefined,
  now: number,
): { title: string; body: string; muted: string | null } {
  switch (kind) {
    case 'backend_offline': {
      const seconds =
        retryAt && retryAt > now ? Math.max(1, Math.ceil((retryAt - now) / 1000)) : null;
      return {
        title: 'Connection lost',
        body: 'Reconnecting…',
        muted: seconds === null ? 'Retrying' : `Retrying in ${seconds}s`,
      };
    }
    case 'no_audio':
      return {
        title: 'No audio detected',
        body: 'Try playing a video or joining a call.',
        muted: 'If audio is already playing, check the tab is not muted.',
      };
    case 'rate_limited':
      return {
        title: 'Slowing down to stay accurate',
        body: 'Too many claims in a short window.',
        muted: 'New claims will resume shortly.',
      };
  }
}

function iconFor(kind: ErrorStateKind): string {
  switch (kind) {
    case 'backend_offline':
      return '⋯';
    case 'no_audio':
      return '◌';
    case 'rate_limited':
      return '◐';
  }
}
