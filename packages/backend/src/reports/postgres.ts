import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { ReportRequest } from '@truthlayer/types';
import type { ReportStore, StoredReport } from './store.js';

const { Pool } = pg;

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS verdict_reports (
  report_id UUID PRIMARY KEY,
  claim_id TEXT NOT NULL,
  session_id TEXT NULL,
  verdict_label TEXT NOT NULL,
  verdict_json JSONB NOT NULL,
  reason TEXT NULL,
  reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

const INSERT_SQL = `
INSERT INTO verdict_reports (
  report_id, claim_id, session_id, verdict_label, verdict_json, reason
) VALUES ($1, $2, $3, $4, $5, $6)
`;

export type PostgresReportStoreOptions = {
  url: string;
};

/**
 * Connect + create the `verdict_reports` table if missing. Returns a
 * PostgresReportStore ready to save reports. Callers should catch + fall
 * back to a JSONL store for dev.
 */
export async function createPostgresReportStore(
  options: PostgresReportStoreOptions,
): Promise<PostgresReportStore> {
  const pool = new Pool({ connectionString: options.url, max: 4 });
  // Fail fast if the URL is bad.
  const client = await pool.connect();
  try {
    await client.query(CREATE_TABLE_SQL);
  } finally {
    client.release();
  }
  return new PostgresReportStore(pool);
}

export class PostgresReportStore implements ReportStore {
  readonly backend = 'postgres' as const;

  constructor(private readonly pool: pg.Pool) {}

  async save(report: ReportRequest): Promise<StoredReport> {
    const reportId = randomUUID();
    await this.pool.query(INSERT_SQL, [
      reportId,
      report.claimId,
      report.sessionId ?? null,
      report.verdict.verdict,
      report.verdict,
      report.reason ?? null,
    ]);
    return { reportId };
  }

  async close(): Promise<void> {
    try {
      await this.pool.end();
    } catch {
      /* ignore */
    }
  }
}
