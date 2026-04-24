import type {
  ExtensionMessage,
  OffscreenStartMessage,
  StartCaptureResponse,
} from './messages.js';

const OFFSCREEN_URL = 'offscreen.html';

chrome.runtime.onMessage.addListener((msg: ExtensionMessage, _sender, sendResponse) => {
  if (msg.type === 'START_CAPTURE') {
    void handleStart(msg.tabId)
      .then((response) => sendResponse(response))
      .catch((err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        console.error('[truthlayer:sw] START_CAPTURE failed', err);
        sendResponse({ ok: false, error } satisfies StartCaptureResponse);
      });
    return true;
  }
  return false;
});

async function handleStart(tabId: number): Promise<StartCaptureResponse> {
  await ensureOffscreen();

  const streamId = await new Promise<string>((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      const err = chrome.runtime.lastError;
      if (err || !id) {
        reject(new Error(err?.message ?? 'no stream id returned'));
        return;
      }
      resolve(id);
    });
  });
  console.log('[truthlayer:sw] stream id acquired for tab', tabId);

  const msg: OffscreenStartMessage = { type: 'OFFSCREEN_START', streamId };
  await chrome.runtime.sendMessage(msg);

  return { ok: true };
}

async function ensureOffscreen(): Promise<void> {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Capture tab audio via the Web Audio API.',
  });
  console.log('[truthlayer:sw] offscreen document created');
}
