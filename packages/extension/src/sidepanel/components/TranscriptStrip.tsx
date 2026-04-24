import { useEffect, useRef } from 'react';
import type { TranscriptEvent } from '@truthlayer/types';
import type { FinalLine } from '../App.js';
import { ListeningIndicator } from './ListeningIndicator.js';

export type TranscriptStripProps = {
  lines: FinalLine[];
  interim: TranscriptEvent | null;
  listening: boolean;
  /** Speaker labels seen this session; rendered as a badge when ≥2. */
  speakers: string[];
};

export function TranscriptStrip({
  lines,
  interim,
  listening,
  speakers,
}: TranscriptStripProps): JSX.Element {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  // Pin to the bottom so the newest line is always visible.
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, interim]);

  return (
    <section className="tl-transcript" aria-label="Live transcript">
      <div className="tl-transcript-meta">
        <ListeningIndicator active={listening} />
        {speakers.length >= 2 && (
          <span className="tl-transcript-speakers" title={speakers.join(', ')}>
            {speakers.length} speakers: {speakers.join(' · ')}
          </span>
        )}
      </div>
      <div className="tl-transcript-scroller" ref={scrollerRef}>
        {lines.map((line) => (
          <div className="tl-transcript-line" key={line.id}>
            {line.speaker && (
              <span className="tl-transcript-speaker">{line.speaker}</span>
            )}
            <span className="tl-transcript-text">{line.text}</span>
          </div>
        ))}
        {interim && interim.text && (
          <div className="tl-transcript-line tl-transcript-interim">
            {interim.speaker && (
              <span className="tl-transcript-speaker">{interim.speaker}</span>
            )}
            <span className="tl-transcript-text">{interim.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
