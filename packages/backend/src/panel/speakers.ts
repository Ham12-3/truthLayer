import type { DiarisedWord } from '../deepgram/format.js';

/**
 * Per-session roster of Deepgram speaker labels. Tracks in first-seen order
 * so the panel can display "s0, s1, s2" in a stable sequence.
 *
 * `observe(words)` returns `true` iff the set grew (i.e. caller should broadcast
 * a `speaker_map` event). Cheap to call on every transcript event; callers do
 * not need to filter.
 */
export class SpeakerRoster {
  private readonly order: string[] = [];
  private readonly seen = new Set<string>();

  observe(words: DiarisedWord[]): boolean {
    let changed = false;
    for (const w of words) {
      if (typeof w.speaker !== 'number') continue;
      const label = `s${w.speaker}`;
      if (!this.seen.has(label)) {
        this.seen.add(label);
        this.order.push(label);
        changed = true;
      }
    }
    return changed;
  }

  snapshot(): string[] {
    return [...this.order];
  }

  get size(): number {
    return this.order.length;
  }
}
