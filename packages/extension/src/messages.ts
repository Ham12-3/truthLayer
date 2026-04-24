export type StartCaptureMessage = {
  type: 'START_CAPTURE';
  tabId: number;
};

export type OffscreenStartMessage = {
  type: 'OFFSCREEN_START';
  streamId: string;
};

export type ExtensionMessage = StartCaptureMessage | OffscreenStartMessage;

export type StartCaptureResponse =
  | { ok: true }
  | { ok: false; error: string };
