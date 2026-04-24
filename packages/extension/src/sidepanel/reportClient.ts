import type { ReportRequest, ReportResponse, Verdict } from '@truthlayer/types';

const DEFAULT_URL = 'http://127.0.0.1:3000/reports';

export async function submitReport(
  claimId: string,
  verdict: Verdict,
  reason: string | null,
  sessionId: string | null,
  url: string = DEFAULT_URL,
): Promise<ReportResponse> {
  const body: ReportRequest = { claimId, verdict, reason, sessionId };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
    return (await res.json()) as ReportResponse;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
