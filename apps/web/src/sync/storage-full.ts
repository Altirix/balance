import { isRecord } from '../db/record';

/**
 * Full device storage (IndexedDB `QuotaExceededError`). Dexie may hand the browser error back as
 * it is, or wrap it (an aborted transaction keeps it as `inner`).
 */
export function isStorageFull(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; isRecord(e) && depth < 5; depth += 1) {
    if (e.name === 'QuotaExceededError') return true;
    e = e.inner ?? e.cause;
  }
  return false;
}

/** A change that could not be kept: the device is full and offline, or the server refused it. */
export class StorageFullError extends Error {
  constructor() {
    super('Device storage is full');
    this.name = 'StorageFullError';
  }
}
