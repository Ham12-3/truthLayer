import { randomUUID } from 'node:crypto';
import type { Claim } from '@truthlayer/types';
import type { DiarisedWord } from '../deepgram/format.js';
import { SentenceBatcher } from './batcher.js';
import type { ClaudeHaikuClassifier } from './classifier.js';
import type { TranscriptWindow } from './transcript-window.js';
import type { TopicTracker } from '../topic/tracker.js';

export const DEFAULT_FLUSH_INTERVAL_MS = 1_200;
export const DEFAULT_MAX_BATCH_SIZE = 10;
export const DEFAULT_CHECK_WORTHINESS_THRESHOLD = 60;

export type PendingSentence = {
  rawSentence: string;
  speaker: string | null;
  spokenAt: number;
  words: DiarisedWord[];
};

export type ThresholdSource = number | (() => number);

export type ClaimDetectorOptions = {
  sessionId: string;
  classifier: ClaudeHaikuClassifier;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  /**
   * Either a fixed number or a getter. Using a getter lets settings changes
   * (Ticket 11) take effect live without recreating the detector.
   */
  checkWorthinessThreshold?: ThresholdSource;
  /**
   * Rolling window of prior finalised sentences. When supplied, the detector
   * snapshots it *before* each classifier call (so context is what was said
   * before the current batch) and pushes the batch's sentences into it
   * *after* classification. Lets Haiku disambiguate pronouns/ellipsis across
   * sentences within a session.
   */
  transcriptWindow?: TranscriptWindow;
  /**
   * Session topic tracker. When supplied, the detector reads `current()` into
   * the classifier options for each batch, calls `markClaim()` for every
   * detected claim, and fires a fire-and-forget `refresh()` when the tracker
   * signals readiness (cooldown + claim-count gated).
   */
  topicTracker?: TopicTracker;
  onClaim: (claim: Claim) => void;
  onError?: (err: unknown) => void;
};

export class ClaimDetector {
  private readonly batcher: SentenceBatcher<PendingSentence>;
  private readonly thresholdSource: ThresholdSource;

  constructor(private readonly options: ClaimDetectorOptions) {
    this.thresholdSource =
      options.checkWorthinessThreshold ?? DEFAULT_CHECK_WORTHINESS_THRESHOLD;

    this.batcher = new SentenceBatcher<PendingSentence>({
      flushIntervalMs: options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS,
      maxBatchSize: options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE,
      onFlush: (items) => this.runBatch(items),
      onError: options.onError,
    });
  }

  private currentThreshold(): number {
    return typeof this.thresholdSource === 'function'
      ? this.thresholdSource()
      : this.thresholdSource;
  }

  ingestFinal(transcript: string, words: DiarisedWord[], spokenAt: number): void {
    const trimmed = transcript.trim();
    if (!trimmed) return;
    const speaker = dominantSpeaker(words);
    // Whisper flush chunks (~3s) routinely contain 2–3 complete sentences.
    // Passing the whole blob to Haiku causes it to score the merged string
    // as one claim — so we split on sentence-terminators first. Deepgram's
    // smart_format already segments finals cleanly, so this is a no-op for
    // single-sentence inputs.
    for (const sentence of splitSentences(trimmed)) {
      this.batcher.push({
        rawSentence: sentence,
        speaker,
        spokenAt,
        words,
      });
    }
  }

  async close(): Promise<void> {
    await this.batcher.close();
  }

  private async runBatch(items: PendingSentence[]): Promise<void> {
    const sentences = items.map((i) => i.rawSentence);
    const context = this.options.transcriptWindow?.snapshot() ?? '';
    const topic = this.options.topicTracker?.current() ?? null;
    const classifyOpts: { context?: string; topic?: string | null } = {};
    if (context) classifyOpts.context = context;
    if (topic) classifyOpts.topic = topic;
    const { classifications } = await this.options.classifier.classify(
      sentences,
      classifyOpts,
    );

    // After classification, batch items become prior context for the NEXT
    // batch. (Pushing before the await would mean the classifier sees its
    // own inputs in context — wrong.)
    if (this.options.transcriptWindow) {
      for (const item of items) {
        this.options.transcriptWindow.push({
          speaker: item.speaker,
          text: item.rawSentence,
          at: item.spokenAt,
        });
      }
    }

    const threshold = this.currentThreshold();
    let detectedInBatch = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const c = classifications[i];
      if (!item || !c) continue;
      if (!c.isClaim) continue;
      if (c.checkWorthiness <= threshold) continue;

      const claim: Claim = {
        id: randomUUID(),
        sessionId: this.options.sessionId,
        speaker: item.speaker,
        spokenAt: item.spokenAt,
        rawSentence: item.rawSentence,
        normalisedClaim: c.extractedClaim || item.rawSentence,
        claimType: c.claimType,
        checkWorthiness: c.checkWorthiness,
      };
      this.options.onClaim(claim);
      detectedInBatch++;
    }

    // Topic refresh cadence is claim-gated, not batch-gated — silence
    // doesn't trigger a refresh, but a flurry of claims does.
    const tracker = this.options.topicTracker;
    const window = this.options.transcriptWindow;
    if (tracker && window && detectedInBatch > 0) {
      for (let i = 0; i < detectedInBatch; i++) tracker.markClaim();
      if (tracker.shouldRefresh()) {
        const transcript = window.snapshot();
        if (transcript) {
          const classifier = this.options.classifier;
          void tracker
            .refresh((t) => classifier.inferTopic(t), transcript)
            .catch((err) => this.options.onError?.(err));
        }
      }
    }
  }
}

/**
 * Split a transcript chunk into sentences. Naïve but fast:
 *   - split on `.`, `!`, `?` followed by whitespace or end-of-string
 *   - drop fragments shorter than 3 chars (trailing "." etc)
 *   - fall back to the original string if no boundaries were found
 */
export function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?])(?:\s+|$)/g)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  return parts.length > 0 ? parts : [text];
}

export function dominantSpeaker(words: DiarisedWord[]): string | null {
  if (words.length === 0) return null;
  const counts = new Map<number, number>();
  const firstSeen = new Map<number, number>();
  for (let i = 0; i < words.length; i++) {
    const s = words[i]?.speaker;
    if (typeof s !== 'number') continue;
    counts.set(s, (counts.get(s) ?? 0) + 1);
    if (!firstSeen.has(s)) firstSeen.set(s, i);
  }
  if (counts.size === 0) return null;

  let winner: number | null = null;
  let bestCount = -1;
  let bestFirst = Number.POSITIVE_INFINITY;
  for (const [speaker, count] of counts) {
    const first = firstSeen.get(speaker) ?? Number.POSITIVE_INFINITY;
    if (count > bestCount || (count === bestCount && first < bestFirst)) {
      winner = speaker;
      bestCount = count;
      bestFirst = first;
    }
  }
  return winner === null ? null : `s${winner}`;
}
