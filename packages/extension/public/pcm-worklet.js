// AudioWorkletProcessor running in the audio-rendering thread. Loaded from the
// offscreen document via `audioWorklet.addModule(chrome.runtime.getURL(...))`.
//
// Job: accumulate Float32 mono audio from the tab, decimate to 16 kHz, convert
// to Int16 PCM, and post it back to the main thread. The main thread forwards
// the buffer over the WebSocket to the backend.
//
// Plain JavaScript (not TypeScript) because the worklet loads as its own ES
// module in a separate realm — no build step wraps this file.
//
// `sampleRate` is a global in the AudioWorkletGlobalScope and gives the
// owning AudioContext's rate (usually 48000 on Windows Chrome).

/* eslint-disable */
const TARGET_SAMPLE_RATE = 16000;
// Emit roughly every ~85 ms of source audio (≈4096 samples at 48 kHz).
const CHUNK_SIZE_SOURCE_SAMPLES = 4096;

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_SAMPLE_RATE;
    this.buffer = [];
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel || channel.length === 0) return true;

    // Accumulate Float32 samples. Each render quantum is 128 samples; we
    // batch a handful of those before paying the postMessage cost.
    for (let i = 0; i < channel.length; i++) {
      this.buffer.push(channel[i]);
    }

    if (this.buffer.length < CHUNK_SIZE_SOURCE_SAMPLES) return true;

    const source = this.buffer;
    this.buffer = [];

    const outLen = Math.floor(source.length / this.ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const srcIdx = Math.floor(i * this.ratio);
      const sample = source[srcIdx] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }

    // Transfer the ArrayBuffer (second arg) so we don't pay a structured-clone
    // copy across the thread boundary.
    this.port.postMessage(pcm.buffer, [pcm.buffer]);
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);
