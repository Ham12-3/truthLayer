export type DiarisedWord = {
  word: string;
  punctuated_word?: string;
  speaker?: number;
};

/**
 * Groups consecutive words by speaker index and returns a string with inline
 * speaker transitions, e.g. "[s0] hello world [s1] nice to meet you".
 *
 * If no words carry a speaker tag, returns the concatenated transcript without
 * labels. If diarisation is off entirely, callers should pass an empty words[]
 * and use the flat transcript field directly.
 */
export function formatDiarisedTranscript(words: DiarisedWord[]): string {
  if (words.length === 0) return '';

  const anySpeaker = words.some((w) => typeof w.speaker === 'number');
  if (!anySpeaker) {
    return words.map((w) => w.punctuated_word ?? w.word).join(' ');
  }

  const parts: string[] = [];
  let currentSpeaker: number | undefined = undefined;
  let buffer: string[] = [];

  const flush = () => {
    if (buffer.length === 0) return;
    parts.push(`[s${currentSpeaker ?? 0}] ${buffer.join(' ')}`);
    buffer = [];
  };

  for (const w of words) {
    const speaker = w.speaker ?? 0;
    if (speaker !== currentSpeaker) {
      flush();
      currentSpeaker = speaker;
    }
    buffer.push(w.punctuated_word ?? w.word);
  }
  flush();

  return parts.join(' ');
}
