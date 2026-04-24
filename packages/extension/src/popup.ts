import type { StartCaptureMessage, StartCaptureResponse } from './messages.js';
import { classifyTab } from './tabsource.js';

const startBtn = document.getElementById('start') as HTMLButtonElement | null;
const panelBtn = document.getElementById(
  'open-panel',
) as HTMLButtonElement | null;
const status = document.getElementById('status') as HTMLParagraphElement | null;
const sourceChip = document.getElementById(
  'source-chip',
) as HTMLSpanElement | null;

if (!startBtn || !panelBtn || !status || !sourceChip) {
  throw new Error('popup: missing DOM nodes');
}

type StatusLevel = 'idle' | 'working' | 'ok' | 'err';

function setStatus(level: StatusLevel, text: string): void {
  if (!status) return;
  status.textContent = text;
  status.classList.remove('is-ok', 'is-working', 'is-err');
  if (level === 'ok') status.classList.add('is-ok');
  else if (level === 'working') status.classList.add('is-working');
  else if (level === 'err') status.classList.add('is-err');
}

// Populate the source chip once on open so the user sees what they're about
// to capture before they click. Popup re-renders every time it's opened, so
// this runs fresh each click of the extension icon.
async function initSource(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const source = classifyTab(tab?.url);
  if (sourceChip) sourceChip.textContent = source.label;
}
void initSource();

async function openSidePanel(): Promise<boolean> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const windowId = tab?.windowId;
  if (windowId === undefined) return false;
  try {
    await chrome.sidePanel.open({ windowId });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStatus('err', `Side panel error: ${msg}`);
    return false;
  }
}

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  setStatus('working', 'starting…');

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus('err', 'no active tab');
    startBtn.disabled = false;
    return;
  }

  // Open the side panel FIRST so we stay inside the user-gesture window.
  // chrome.sidePanel.open() needs a user activation; if tab capture below
  // takes a moment, the gesture is already consumed by the time we'd call
  // it after, and some Chromium versions reject that.
  const panelOpened = await openSidePanel();

  const source = classifyTab(tab.url);
  const message: StartCaptureMessage = { type: 'START_CAPTURE', tabId: tab.id };
  const response = (await chrome.runtime.sendMessage(
    message,
  )) as StartCaptureResponse;

  if (response?.ok) {
    setStatus(
      'ok',
      panelOpened
        ? `capturing ${source.label} — panel open`
        : `capturing ${source.label}`,
    );
    // Let the user see the confirmation, then close the popup so the side
    // panel takes focus. Non-destructive — if they want to stay in the
    // popup they can just not wait for the close.
    setTimeout(() => window.close(), 600);
  } else {
    setStatus('err', `error: ${response?.error ?? 'unknown'}`);
    startBtn.disabled = false;
  }
});

panelBtn.addEventListener('click', async () => {
  const opened = await openSidePanel();
  if (opened) setStatus('ok', 'panel opened');
});
