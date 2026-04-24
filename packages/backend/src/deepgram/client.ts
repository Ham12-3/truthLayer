import {
  createClient,
  LiveTranscriptionEvents,
  type LiveClient,
} from '@deepgram/sdk';
import { formatDiarisedTranscript, type DiarisedWord } from './format.js';
import type {
  TranscriptionClient,
  TranscriptionHandlers,
  TranscriptPayload,
} from '../transcription/types.js';

/** @deprecated Use `TranscriptPayload` from `../transcription/types.js`. */
export type DeepgramTranscriptPayload = TranscriptPayload;

export type DeepgramClientOptions = {
  apiKey: string;
  model?: string;
  language?: string;
  sampleRate?: number;
  channels?: number;
};

/** @deprecated Use `TranscriptionHandlers` from `../transcription/types.js`. */
export type DeepgramClientHandlers = TranscriptionHandlers;

type LiveResultsMessage = {
  is_final?: boolean;
  speech_final?: boolean;
  channel?: {
    alternatives?: Array<{
      transcript?: string;
      words?: DiarisedWord[];
    }>;
  };
};

const CLOSE_TIMEOUT_MS = 2_000;

export class DeepgramLiveClient implements TranscriptionClient {
  private live: LiveClient | null = null;
  private closed = false;

  constructor(
    private readonly options: DeepgramClientOptions,
    private readonly handlers: TranscriptionHandlers,
  ) {}

  async connect(): Promise<void> {
    const client = createClient(this.options.apiKey);
    const live = client.listen.live({
      model: this.options.model ?? 'nova-3',
      language: this.options.language ?? 'en',
      encoding: 'linear16',
      sample_rate: this.options.sampleRate ?? 16_000,
      channels: this.options.channels ?? 1,
      diarize: true,
      interim_results: true,
      smart_format: true,
      punctuate: true,
    });

    this.live = live;

    live.on(LiveTranscriptionEvents.Transcript, (raw: unknown) => {
      const payload = this.parseTranscript(raw);
      if (payload) this.handlers.onTranscript(payload);
    });

    live.on(LiveTranscriptionEvents.Error, (err: unknown) => {
      this.handlers.onError?.(err);
    });

    live.on(LiveTranscriptionEvents.Close, () => {
      this.handlers.onClose?.();
    });

    await new Promise<void>((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (err: unknown) => {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const cleanup = () => {
        live.removeListener(LiveTranscriptionEvents.Open, onOpen);
        live.removeListener(LiveTranscriptionEvents.Error, onError);
      };
      live.once(LiveTranscriptionEvents.Open, onOpen);
      live.once(LiveTranscriptionEvents.Error, onError);
    });
  }

  send(chunk: Buffer): void {
    if (this.closed || !this.live) return;
    try {
      // @deepgram/sdk expects ArrayBuffer | SharedArrayBuffer | Blob. Node Buffer
      // views into a shared pool, so slice to a standalone ArrayBuffer.
      const ab = chunk.buffer.slice(
        chunk.byteOffset,
        chunk.byteOffset + chunk.byteLength,
      ) as ArrayBuffer;
      this.live.send(ab);
    } catch {
      // dropped while the connection is tearing down; callers already log errors via onError
    }
  }

  async close(): Promise<void> {
    if (this.closed || !this.live) return;
    this.closed = true;
    const live = this.live;
    try {
      live.requestClose();
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, CLOSE_TIMEOUT_MS);
      live.once(LiveTranscriptionEvents.Close, () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    this.live = null;
  }

  private parseTranscript(raw: unknown): DeepgramTranscriptPayload | null {
    const msg = raw as LiveResultsMessage;
    const alt = msg?.channel?.alternatives?.[0];
    const transcript = alt?.transcript?.trim() ?? '';
    if (!transcript) return null;

    const words = alt?.words ?? [];
    return {
      isFinal: Boolean(msg?.is_final),
      speechFinal: Boolean(msg?.speech_final),
      transcript,
      diarised: formatDiarisedTranscript(words),
      words,
    };
  }
}
