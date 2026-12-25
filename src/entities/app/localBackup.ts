import type { ExportMetadata } from './types';

export type SnapshotSource = 'auto' | 'manual' | 'restore';

export interface SnapshotRecord {
  id: string;
  meta: ExportMetadata;
  json: string;
}

export interface SnapshotSummary {
  id: string;
  createdAt: number;
  source: SnapshotSource;
  tasks: number;
  projects: number;
  notes: number;
  events: number;
}

// Settings loads this small index only, even if the snapshots contain years of history.
export interface BackupState {
  key: 'local';
  snapshots: SnapshotSummary[];
  lastExportAt?: number;
  restoredAt?: number;
  checkedAt?: number;
}
