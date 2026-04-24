export type TabSource =
  | { kind: 'youtube'; label: 'YouTube' }
  | { kind: 'meet'; label: 'Google Meet' }
  | { kind: 'other'; label: 'Tab' };

/**
 * Classify the active tab's URL. Used by the popup status line and the
 * backend source telemetry. Keep the set narrow — new sources go here, not
 * scattered across callers.
 */
export function classifyTab(url: string | undefined): TabSource {
  if (!url) return { kind: 'other', label: 'Tab' };
  try {
    const host = new URL(url).host.toLowerCase();
    if (host === 'meet.google.com') {
      return { kind: 'meet', label: 'Google Meet' };
    }
    if (host.endsWith('youtube.com') || host === 'youtu.be') {
      return { kind: 'youtube', label: 'YouTube' };
    }
  } catch {
    /* fall through */
  }
  return { kind: 'other', label: 'Tab' };
}
