import type { BalanceDb } from '../../db/schema';
import { BLOB_CACHE_MAX_BYTES } from './constants';
import { asPhotoRow } from './types';

/**
 * Keeps the local file cache under `BLOB_CACHE_MAX_BYTES`. It removes the least recently viewed
 * files that the server already holds (`uploaded` and `remote`), oldest first, and keeps their
 * `attachments` rows, so the photo loads again on demand. A file that waits for its upload is
 * never removed. `keepId` is a file that is on screen now. Returns the number of files removed.
 */
export async function enforceCacheBound(
  db: BalanceDb,
  options: { maxBytes?: number; keepId?: string; now?: number } = {},
): Promise<number> {
  const max = options.maxBytes ?? BLOB_CACHE_MAX_BYTES;
  return db.transaction('rw', ['blobs', 'attachments'], async (tx) => {
    let total = 0;
    const evictable: { id: string; size: number; viewed: number }[] = [];
    await tx.blobs.each((b) => {
      total += b.blob.size;
      if (b.state === 'uploaded' || b.state === 'remote') {
        evictable.push({ id: b.attachment_id, size: b.blob.size, viewed: 0 });
      }
    });
    if (total <= max) return 0;
    const rows = await tx.attachments.bulkGet(evictable.map((e) => e.id));
    evictable.forEach((e, i) => {
      e.viewed = asPhotoRow(rows[i])?.data.viewed_at ?? 0;
    });
    evictable.sort((a, b) => a.viewed - b.viewed);
    const gone: string[] = [];
    for (const e of evictable) {
      if (total <= max) break;
      if (e.id === options.keepId) continue;
      total -= e.size;
      gone.push(e.id);
    }
    await tx.blobs.bulkDelete(gone);
    return gone.length;
  });
}
