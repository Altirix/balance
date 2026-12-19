import { MAX_BACKUP_FILE_BYTES, MAX_EXPORT_FILE_BYTES } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { sha256Hex } from '../attachments/image';
import { looksLikeZip } from '../data-file/kind';
import { matchBackupPhotos, readBackupZip } from './backup';
import type { ImportPlan } from './plan';
import {
  prepareImport,
  type ImportErrorCode,
  type ImportRefusal,
  type PreparedImport,
} from './restore';
import { restorePhotos } from './run-import';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { t } from '../../i18n';

// The file check and photo sending that both restores share: a new group, or this group.
const BYTES_PER_MB = 1024 * 1024;

/** Bytes read to tell a zip from a JSON file. */
const HEAD_BYTES = 4;

/** The photo files of a backup zip that match the file, or null for a JSON file. */
export type BackupPhotos = Awaited<ReturnType<typeof matchBackupPhotos>> | null;

/**
 * Sends the photos of a backup ZIP after the history. Photos the run cannot send stay queued,
 * and the app sends them later on its own. Returns a sentence for photos that did not all reach
 * the server, or null when they did or the file had none.
 */
export async function sendPhotos(
  plan: Pick<ImportPlan, 'groupId' | 'photos'>,
  photos: BackupPhotos,
  onProgress: (sent: number, total: number) => void,
): Promise<string | null> {
  if (photos === null) return null;
  const tally = await restorePhotos(plan, photos.blobs, onProgress);
  const s = t.exportData.import;
  const parts = [
    tally.waiting > 0 ? s.photosWaiting(tally.waiting) : null,
    tally.noRoom > 0 ? s.photosNoRoom(tally.noRoom) : null,
    tally.refused > 0 ? s.photosRefused(tally.refused) : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' ');
}

/** Sentence for a refused file. */
export function refusalText(refusal: ImportRefusal): string {
  const e = t.exportData.import.errors;
  const messages: Record<ImportErrorCode, string> = {
    'too-large': e.tooLarge(Math.floor((refusal.limit ?? MAX_EXPORT_FILE_BYTES) / BYTES_PER_MB)),
    'not-json': e.notJson,
    'not-zip': e.notZip,
    'not-export': e.notExport,
    'newer-version': e.newerVersion,
    'too-many-events': e.tooManyEvents(refusal.limit ?? 0),
    invalid: e.invalid,
    replay: e.replay,
    balances: e.balances,
    creator: e.creator,
    author: e.author,
  };
  return messages[refusal.code];
}

/** The checked file, and the matching photo files when it is a zip. */
export async function checkBackupFile(
  file: File,
): Promise<{ result: PreparedImport | ImportRefusal; photos: BackupPhotos }> {
  const zip = looksLikeZip(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
  const limit = zip ? MAX_BACKUP_FILE_BYTES : MAX_EXPORT_FILE_BYTES;
  if (file.size > limit) return { result: { ok: false, code: 'too-large', limit }, photos: null };
  if (!zip) {
    const result = prepareImport(await file.text(), file.size, await getDeviceId());
    return { result, photos: null };
  }
  const contents = await readBackupZip(new Uint8Array(await file.arrayBuffer()));
  if (!contents.ok) return { result: contents, photos: null };
  const result = prepareImport(contents.jsonText, contents.jsonBytes, await getDeviceId());
  if (!result.ok) return { result, photos: null };
  return { result, photos: await matchBackupPhotos(result.photos, contents.files) };
}

/** SHA-256 of the whole file, for `import.committed`. */
export async function fileSha256(file: File): Promise<string> {
  return sha256Hex(new Uint8Array(await file.arrayBuffer()));
}

/** True when the server refused changes because it had no exchange rate for them. */
export function refusedForRates(code: string | null): boolean {
  return code === RATE_UNAVAILABLE_CODE;
}
