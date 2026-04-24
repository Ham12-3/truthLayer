import { useState } from 'react';
import type { VerdictSource } from '@truthlayer/types';

export type SourceChipProps = {
  source: VerdictSource;
  expanded?: boolean;
};

/**
 * Publisher favicon (first-party only — fetched from the source's own origin,
 * no Google favicon service / third-party lookup) with a text fallback.
 */
export function SourceChip({
  source,
  expanded = false,
}: SourceChipProps): JSX.Element {
  const [faviconFailed, setFaviconFailed] = useState(false);
  const host = safeHost(source.url);
  const faviconUrl = host ? `https://${host}/favicon.ico` : null;

  return (
    <a
      className={`tl-chip tl-chip-${source.tier} ${expanded ? 'tl-chip-expanded' : ''}`}
      href={source.url}
      target="_blank"
      rel="noreferrer"
      title={`${source.publisher} — ${source.url}`}
    >
      {faviconUrl && !faviconFailed ? (
        <img
          className="tl-chip-favicon"
          src={faviconUrl}
          alt=""
          onError={() => setFaviconFailed(true)}
        />
      ) : (
        <span className="tl-chip-favicon tl-chip-favicon-placeholder" />
      )}
      <span className="tl-chip-publisher">{source.publisher}</span>
      {expanded && source.publishedAt && (
        <span className="tl-chip-date">{source.publishedAt}</span>
      )}
    </a>
  );
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
