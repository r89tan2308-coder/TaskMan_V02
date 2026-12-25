import { getAppMetaValue, RESTORE_VERSION } from '../db/repositories/appMetaRepo';

export class RestoreConflictError extends Error {
  constructor() {
    super('The database was restored after this editor opened.');
    this.name = 'RestoreConflictError';
  }
}

export async function readRestoreVersion(): Promise<string | null> {
  return (await getAppMetaValue<string>(RESTORE_VERSION)) ?? null;
}

// Call within the same transaction as the write, including db.appMeta in its scope.
export async function assertRestoreVersion(expected: string | null) {
  if (expected !== await readRestoreVersion()) throw new RestoreConflictError();
}
