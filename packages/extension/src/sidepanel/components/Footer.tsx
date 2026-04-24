export type FooterProps = {
  onOpenSettings: () => void;
};

export function Footer({ onOpenSettings }: FooterProps): JSX.Element {
  return (
    <footer className="tl-footer">
      <button
        type="button"
        className="tl-footer-link"
        onClick={onOpenSettings}
      >
        Settings
      </button>
      <button type="button" className="tl-footer-link" disabled>
        History
      </button>
    </footer>
  );
}
