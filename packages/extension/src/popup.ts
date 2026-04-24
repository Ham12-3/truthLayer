import type { StartCaptureMessage, StartCaptureResponse } from './messages.js';
import { classifyTab } from './tabsource.js';

const startBtn = document.getElementById('start') as HTMLButtonElement | null;
const panelBtn = document.getElementById(
  'open-panel',
) as HTMLButtonElement | null;
const status = document.getElementById('status') as HTMLParagraphElement | null;

if (!startBtn || !panelBtn || !status) {
  throw new Error('popup: missing DOM nodes');
}

// Tell the user what kind of tab we think they're on so they know whether to
// expect transcripts. Runs once on open — the popup closes after interaction.
void (async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const source = classifyTab(tab?.url);
  status.textContent = `Source: ${source.label}. Idle.`;
})();

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  status.textContent = 'Starting…';

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    status.textContent = 'No active tab';
    startBtn.disabled = false;
    return;
  }
  const source = classifyTab(tab.url);

  const message: StartCaptureMessage = { type: 'START_CAPTURE', tabId: tab.id };
  const response = (await chrome.runtime.sendMessage(
    message,
  )) as StartCaptureResponse;

  if (response?.ok) {
    status.textContent = `Capturing ${source.label} — open the side panel to see transcript.`;
  } else {
    status.textContent = `Error: ${response?.error ?? 'unknown'}`;
    startBtn.disabled = false;
  }
});

panelBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const windowId = tab?.windowId;
  if (windowId === undefined) {
    status.textContent = 'No active window';
    return;
  }
  try {
    await chrome.sidePanel.open({ windowId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    status.textContent = `Side panel error: ${msg}`;
  }
});
