export type ListeningIndicatorProps = {
  active: boolean;
};

export function ListeningIndicator({
  active,
}: ListeningIndicatorProps): JSX.Element {
  return (
    <div
      className={`tl-listening ${active ? 'tl-listening-active' : 'tl-listening-idle'}`}
      role="status"
      aria-live="polite"
    >
      <span className="tl-listening-pip" aria-hidden="true" />
      <span className="tl-listening-pip" aria-hidden="true" />
      <span className="tl-listening-pip" aria-hidden="true" />
      <span className="tl-listening-label">
        {active ? 'Listening…' : 'Not listening'}
      </span>
    </div>
  );
}
