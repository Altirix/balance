/**
 * Full device storage (IndexedDB `QuotaExceededError`). Dexie may hand the browser error back as
 * it is, or wrap it (an aborted transaction keeps it as `inner`).
 */
export function isStorageFull(error: unknown): boolean {
  for (
    let e: unknown = error, depth = 0;
    typeof e === 'object' && e !== null && depth < 5;
    depth += 1
  ) {
    if ((e as { name?: unknown }).name === 'QuotaExceededError') return true;
    e = (e as { inner?: unknown; cause?: unknown }).inner ?? (e as { cause?: unknown }).cause;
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
