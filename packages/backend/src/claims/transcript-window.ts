export type WindowEntry = {
  speaker: string | null;
  text: string;
  at: number;
};

const DEFAULT_MAX_ENTRIES = 12;
const DEFAULT_MAX_AGE_MS = 90_000;

/**
 * Rolling context of recently-finalised sentences per session.
 *
 * Exists so the Haiku classifier and Sonnet synthesiser don't look at each
 * sentence in isolation — a claim like "the drop is misleading" means nothing
 * without the prior "inflation fell to 2.3%" it's reacting to.
 *
 * Capped by both entry count and age so long sessions don't grow the prompt
 * payload unboundedly. Window holds ONLY sentences that were already
 * classified — the current batch is passed in separately so callers can
 * render it as "Input" while the window is rendered as "Conversation context".
 */
export class TranscriptWindow {
  private readonly entries: WindowEntry[] = [];

  constructor(
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
    private readonly maxAgeMs: number = DEFAULT_MAX_AGE_MS,
  ) {}

  push(entry: WindowEntry): void {
    this.entries.push(entry);
    this.prune(entry.at);
  }

  /**
   * Render the window as prompt-ready text, oldest first. Empty string when
   * nothing remains after pruning — callers should skip emitting the
   * "Conversation context:" header in that case.
   */
  snapshot(now: number = Date.now()): string {
    this.prune(now);
    if (this.entries.length === 0) return '';
    return this.entries
      .map((e) => {
        const sp = e.speaker ? `[${e.speaker}] ` : '';
        return `${sp}${e.text}`;
      })
      .join('\n');
  }

  get size(): number {
    return this.entries.length;
  }

  private prune(now: number): void {
    const cutoff = now - this.maxAgeMs;
    while (this.entries.length > 0 && this.entries[0]!.at < cutoff) {
      this.entries.shift();
    }
    while (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
  }
}
