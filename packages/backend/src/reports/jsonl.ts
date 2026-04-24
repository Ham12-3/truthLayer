import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ReportRequest } from '@truthlayer/types';
import type { ReportStore, StoredReport } from './store.js';

/**
 * JSONL report store. Writes one report per line to a local file. Good enough
 * for dev when DATABASE_URL isn't set — the Report button still produces
 * durable evidence. Rotation / retention is a future concern.
 */
export class JsonlReportStore implements ReportStore {
  readonly backend = 'jsonl' as const;

  constructor(private readonly filePath: string) {}

  async save(report: ReportRequest): Promise<StoredReport> {
    const reportId = randomUUID();
    const line = JSON.stringify({ reportId, reportedAt: new Date().toISOString(), ...report });
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, line + '\n', 'utf8');
    return { reportId };
  }
}
