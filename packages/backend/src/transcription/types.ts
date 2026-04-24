import type { DiarisedWord } from '../deepgram/format.js';

/**
 * Unified transcript payload across providers. Deepgram fills all fields;
 * Whisper leaves `words` empty and sets `diarised === transcript` because the
 * local image has no speaker diarisation.
 */
export type TranscriptPayload = {
  isFinal: boolean;
  speechFinal: boolean;
  transcript: string;
  diarised: string;
  words: DiarisedWord[];
};

export type TranscriptionHandlers = {
  onTranscript: (payload: TranscriptPayload) => void;
  onError?: (err: unknown) => void;
  onClose?: () => void;
};

/**
 * Shared contract every transcription provider implements. The /audio socket
 * handler calls these three methods — it doesn't know (or care) which
 * provider is behind them.
 */
export interface TranscriptionClient {
  connect(): Promise<void>;
  send(chunk: Buffer): void;
  close(): Promise<void>;
}
