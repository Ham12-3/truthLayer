import { DeepgramLiveClient } from '../deepgram/client.js';
import { WhisperLocalClient } from './whisper.js';
import type {
  TranscriptionClient,
  TranscriptionHandlers,
} from './types.js';

export type TranscriptionProvider = 'deepgram' | 'whisper' | 'none';

export type TranscriptionFactoryOptions = {
  provider: TranscriptionProvider;
  deepgramApiKey?: string | undefined;
  deepgramModel?: string | undefined;
  whisperUrl?: string | undefined;
  whisperFlushMs?: number | undefined;
  handlers: TranscriptionHandlers;
};

export function createTranscriptionClient(
  opts: TranscriptionFactoryOptions,
): TranscriptionClient | null {
  if (opts.provider === 'whisper') {
    if (!opts.whisperUrl) return null;
    return new WhisperLocalClient(
      {
        url: opts.whisperUrl,
        ...(opts.whisperFlushMs !== undefined
          ? { flushIntervalMs: opts.whisperFlushMs }
          : {}),
      },
      opts.handlers,
    );
  }
  if (opts.provider === 'deepgram') {
    if (!opts.deepgramApiKey) return null;
    return new DeepgramLiveClient(
      {
        apiKey: opts.deepgramApiKey,
        ...(opts.deepgramModel !== undefined
          ? { model: opts.deepgramModel }
          : {}),
      },
      opts.handlers,
    );
  }
  return null;
}

/**
 * Auto-select a provider when the user hasn't set `TRANSCRIPTION_PROVIDER`:
 *   1. Explicit env wins.
 *   2. Local whisper if `WHISPER_URL` is set (prefer free/offline).
 *   3. Deepgram if `DEEPGRAM_API_KEY` is set.
 *   4. `none` — backend still runs, just WAV-records without transcription.
 */
export function pickProvider(env: {
  TRANSCRIPTION_PROVIDER?: string | undefined;
  WHISPER_URL?: string | undefined;
  DEEPGRAM_API_KEY?: string | undefined;
}): TranscriptionProvider {
  if (env.TRANSCRIPTION_PROVIDER === 'whisper') return 'whisper';
  if (env.TRANSCRIPTION_PROVIDER === 'deepgram') return 'deepgram';
  if (env.WHISPER_URL) return 'whisper';
  if (env.DEEPGRAM_API_KEY) return 'deepgram';
  return 'none';
}
