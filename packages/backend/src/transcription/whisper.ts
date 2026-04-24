import type { DiarisedWord } from '../deepgram/format.js';
import type {
  TranscriptionClient,
  TranscriptionHandlers,
} from './types.js';
import { pcmToWav } from './wav.js';

export type WhisperLocalClientOptions = {
  /** Base URL for the whisper-asr-webservice instance. Trailing slash OK. */
  url: string;
  /** Flush cadence. Lower = faster first-verdict, higher = better transcript chunks. */
  flushIntervalMs?: number;
  sampleRate?: number;
  language?: string;
  fetchImpl?: typeof fetch;
};

const DEFAULT_FLUSH_MS = 2_000;
const DEFAULT_SAMPLE_RATE = 16_000;
/** Skip flushes shorter than ~0.75 s — tiny chunks transcribe poorly. */
const MIN_PCM_BYTES = 24_000;

type WhisperWord = { start?: number; end?: number; word?: string };
type WhisperSegment = {
  start?: number;
  end?: number;
  text?: string;
  words?: WhisperWord[];
};
type WhisperResponse = {
  text?: string;
  segments?: WhisperSegment[];
  language?: string;
};

/**
 * Local Whisper transcription via the onerahmet/openai-whisper-asr-webservice
 * HTTP API. Buffers linear16 PCM chunks from the /audio socket and flushes
 * every `flushIntervalMs` as a WAV POST to `/asr`.
 *
 * Trade-offs vs Deepgram:
 *   - No interim transcripts (every emit has `isFinal: true`).
 *   - No diarisation — all words emitted without a speaker index, so the
 *     side panel shows claims / transcripts with no speaker chip.
 *   - Higher latency: audio-to-transcript wait ≈ flushIntervalMs + inference.
 *   - Runs entirely offline once the model image is cached.
 */
export class WhisperLocalClient implements TranscriptionClient {
  private buffers: Buffer[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private sending = false;
  private closed = false;
  private readonly baseUrl: string;
  private readonly flushIntervalMs: number;
  private readonly sampleRate: number;
  private readonly language: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    options: WhisperLocalClientOptions,
    private readonly handlers: TranscriptionHandlers,
  ) {
    this.baseUrl = options.url.replace(/\/$/, '');
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_MS;
    this.sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
    this.language = options.language ?? 'en';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async connect(): Promise<void> {
    // Sanity-check the server is reachable before we accept audio. Fail
    // loud — the caller catches this and the session keeps working as
    // WAV-only recording, same as a bad Deepgram key would.
    const probe = await this.fetchImpl(`${this.baseUrl}/docs`).catch(
      () => null,
    );
    if (!probe || !probe.ok) {
      throw new Error(`whisper server unreachable at ${this.baseUrl}`);
    }
    this.flushTimer = setInterval(() => {
      void this.flush().catch((err) => this.handlers.onError?.(err));
    }, this.flushIntervalMs);
  }

  send(chunk: Buffer): void {
    if (this.closed) return;
    // Copy because the caller reuses its buffer pool. Cheap at 16 kHz mono
    // (~32 KB/s) and avoids subtle clobbering across async flushes.
    this.buffers.push(Buffer.from(chunk));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.flushTimer) clearInterval(this.flushTimer);
    try {
      await this.flush();
    } catch (err) {
      this.handlers.onError?.(err);
    }
    this.handlers.onClose?.();
  }

  private async flush(): Promise<void> {
    if (this.sending) return;
    if (this.buffers.length === 0) return;

    const pcm = Buffer.concat(this.buffers);
    if (pcm.length < MIN_PCM_BYTES) return; // give it another cycle

    this.buffers = [];
    this.sending = true;

    try {
      const wav = pcmToWav(pcm, this.sampleRate, 1);
      const form = new FormData();
      form.append(
        'audio_file',
        new Blob([wav], { type: 'audio/wav' }),
        'chunk.wav',
      );

      const url = new URL('/asr', this.baseUrl);
      url.searchParams.set('task', 'transcribe');
      url.searchParams.set('language', this.language);
      url.searchParams.set('output', 'json');
      url.searchParams.set('word_timestamps', 'true');
      url.searchParams.set('encode', 'true');

      const res = await this.fetchImpl(url.toString(), {
        method: 'POST',
        body: form,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`whisper ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = (await res.json()) as WhisperResponse;
      const transcript = (data.text ?? '').trim();
      if (!transcript) return;

      const words = flattenWords(data.segments);
      this.handlers.onTranscript({
        isFinal: true,
        speechFinal: true,
        transcript,
        diarised: transcript, // no speaker labels from local whisper
        words,
      });
    } finally {
      this.sending = false;
    }
  }
}

function flattenWords(
  segments: WhisperSegment[] | undefined,
): DiarisedWord[] {
  if (!segments) return [];
  const out: DiarisedWord[] = [];
  for (const seg of segments) {
    if (!seg.words) continue;
    for (const w of seg.words) {
      const word = w.word?.trim();
      if (!word) continue;
      // No speaker index — downstream `dominantSpeaker()` returns null for
      // zero-tag word sets, which is exactly what we want for whisper.
      out.push({ word });
    }
  }
  return out;
}
