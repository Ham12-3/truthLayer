import type { ReportRequest } from '@truthlayer/types';

export type StoredReport = {
  reportId: string;
};

export interface ReportStore {
  readonly backend: 'postgres' | 'jsonl';
  save(report: ReportRequest): Promise<StoredReport>;
  close?(): Promise<void>;
}
