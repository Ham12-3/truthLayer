import type { ExtensionMessage } from './messages.js';

const WS_URL = 'ws://127.0.0.1:3000/audio';
const WORKLET_PATH = 'pcm-worklet.js';
const LOG_EVERY_N_CHUNKS = 50;

let active = false;

chrome.runtime.onMessage.addListener((msg: ExtensionMessage) => {
  if (msg.type === 'OFFSCREEN_START') {
    if (active) {
      console.warn('[truthlayer:audio] capture already active, ignoring');
      return;
    }
    active = true;
    void startCapture(msg.streamId).catch((err: unknown) => {
      active = false;
      console.error('[truthlayer:audio] capture failed', err);
    });
  }
});

async function startCapture(streamId: string): Promise<void> {
  const ws = await openSocket(WS_URL);
  console.log('[truthlayer:ws] connected', WS_URL);

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      // Chromium-specific tab-capture constraint. Not in standard lib.d.ts.
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
    video: false,
  });

  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);

  // Pass-through so the tab's audio stays audible. Without this,
  // chrome.tabCapture mutes the tab audibly.
  source.connect(ctx.destination);

  // Load the AudioWorkletProcessor module from the extension's own origin.
  // Must resolve inside the offscreen document's URL scope — chrome.runtime
  // provides that. Falling back to ScriptProcessor would silence the
  // deprecation warning but reintroduces main-thread jank.
  const workletUrl = chrome.runtime.getURL(WORKLET_PATH);
  await ctx.audioWorklet.addModule(workletUrl);

  const node = new AudioWorkletNode(ctx, 'pcm-processor');
  let chunkIndex = 0;
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(event.data);
    chunkIndex++;
    if (chunkIndex % LOG_EVERY_N_CHUNKS === 0) {
      console.log(`[truthlayer:audio] sent ${chunkIndex} chunks`);
    }
  };

  source.connect(node);
  // The node needs to participate in a render graph to have `process()`
  // invoked; connecting it to destination is the simplest path. The
  // processor outputs silence by design, so this is inaudible.
  node.connect(ctx.destination);

  // Graceful cleanup when the stream or socket go away.
  const [track] = stream.getAudioTracks();
  track?.addEventListener('ended', () => {
    console.log('[truthlayer:audio] track ended, closing socket');
    ws.close();
  });

  ws.addEventListener('close', () => {
    console.log('[truthlayer:ws] closed');
    try {
      node.port.onmessage = null;
      node.disconnect();
      source.disconnect();
      void ctx.close();
    } catch (err) {
      console.warn('[truthlayer:audio] teardown error', err);
    }
    track?.stop();
    active = false;
  });

  console.log('[truthlayer:audio] capture started', {
    sourceSampleRate: ctx.sampleRate,
    targetSampleRate: 16_000,
    processor: 'AudioWorkletNode',
  });
}

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const onOpen = () => {
      cleanup();
      resolve(ws);
    };
    const onError = () => {
      cleanup();
      reject(new Error(`WebSocket failed to open: ${url}`));
    };
    const cleanup = () => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onError);
    };
    ws.addEventListener('open', onOpen);
    ws.addEventListener('error', onError);
  });
}
