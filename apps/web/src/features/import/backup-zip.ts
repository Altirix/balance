import {
  BACKUP_FILE_EXTENSIONS,
  BACKUP_FILES_DIR,
  BACKUP_JSON_NAME,
  MAX_BACKUP_FILE_BYTES,
  MAX_EXPORT_EVENTS,
  MAX_EXPORT_FILE_BYTES,
  maxAttachmentBytes,
  AttachmentMime,
} from '@balance/schema';
import { sha256Hex } from '../attachments/image';
import { looksLikeZip } from '../data-file/kind';
import type { ImportRefusal, LivePhoto } from './backup-check';

/* Reading a backup zip (F13) that `buildBackupZip` wrote: `balance.json` and the photo files. */

const PHOTO_NAME = new RegExp(
  `^${BACKUP_FILES_DIR}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(${Object.values(
    BACKUP_FILE_EXTENSIONS,
  ).join('|')})$`,
);

const MIME_OF_EXTENSION = new Map<string, AttachmentMime>(
  AttachmentMime.options.map((mime) => [BACKUP_FILE_EXTENSIONS[mime], mime]),
);
/** What a backup zip holds before any check: the JSON, and photo files by attachment ID. */
interface BackupContents {
  readonly ok: true;
  readonly jsonText: string;
  readonly jsonBytes: number;
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
}

/**
 * Most bytes unpacking may hold in memory: a full zip of stored photos and the largest JSON,
 * which deflates well. Sizes are those the zip declares; fflate never writes more.
 */
const MAX_BACKUP_UNPACKED_BYTES = MAX_BACKUP_FILE_BYTES + MAX_EXPORT_FILE_BYTES;

/** `balance.json` and at most one photo for each event. */
const MAX_BACKUP_ENTRIES = 1 + MAX_EXPORT_EVENTS;

/**
 * An entry before unpacking: a stored entry is copied at `size` whatever it declares, a deflated
 * one is never unpacked past `originalSize`.
 */
interface ZipEntryInfo {
  readonly name: string;
  readonly size: number;
  readonly originalSize: number;
}

const entryBytes = (entry: ZipEntryInfo) => Math.max(entry.size, entry.originalSize);

/** Largest size of an entry that is read (`balance.json` or a photo file); -1 for any other. */
function entryLimit(name: string): number {
  if (name === BACKUP_JSON_NAME) return MAX_EXPORT_FILE_BYTES;
  const ext = PHOTO_NAME.exec(name)?.[2];
  const mime = ext === undefined ? undefined : MIME_OF_EXTENSION.get(ext);
  return mime === undefined ? -1 : maxAttachmentBytes(mime);
}

/** An entry is read when its name is known and it is within its own limit. */
const wanted = (entry: ZipEntryInfo) => entryBytes(entry) <= entryLimit(entry.name);

/**
 * Throws when the entries to read do not fit in memory together, or there are too many. Reads
 * only the central directory, so a zip bomb (many entries, or entries that share their data) is
 * refused before any memory is used for it.
 */
function checkUnpackedSize(
  unzipSync: (data: Uint8Array, opts: { filter: (entry: ZipEntryInfo) => boolean }) => unknown,
  bytes: Uint8Array,
): void {
  let entries = 0;
  let total = 0;
  unzipSync(bytes, {
    filter: (entry) => {
      entries += 1;
      if (wanted(entry)) total += entryBytes(entry);
      if (entries > MAX_BACKUP_ENTRIES || total > MAX_BACKUP_UNPACKED_BYTES) {
        throw new Error('The zip unpacks too large');
      }
      return false;
    },
  });
}

/**
 * Unpacks a backup zip: only `balance.json` and photo files within their declared limits, after
 * the memory bound check, so a crafted zip cannot fill the memory. Refuses a file that is not a
 * zip or holds no `balance.json`.
 */
export async function readBackupZip(bytes: Uint8Array): Promise<BackupContents | ImportRefusal> {
  if (bytes.length > MAX_BACKUP_FILE_BYTES) {
    return { ok: false, code: 'too-large', limit: MAX_BACKUP_FILE_BYTES };
  }
  if (!looksLikeZip(bytes)) return { ok: false, code: 'not-zip' };
  const { unzipSync, strFromU8 } = await import('fflate');
  let entries: Record<string, Uint8Array<ArrayBuffer>>;
  try {
    checkUnpackedSize(unzipSync, bytes);
    entries = unzipSync(bytes, { filter: wanted });
  } catch {
    return { ok: false, code: 'not-zip' };
  }
  const json = entries[BACKUP_JSON_NAME];
  if (json === undefined) return { ok: false, code: 'not-export' };
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const [name, data] of Object.entries(entries)) {
    const id = PHOTO_NAME.exec(name)?.[1];
    if (id !== undefined) files.set(id, data);
  }
  return { ok: true, jsonText: strFromU8(json), jsonBytes: json.length, files };
}

/** The zip's photo files that match the file's photos in size and SHA-256; the rest are missing. */
export async function matchBackupPhotos(
  photos: readonly LivePhoto[],
  files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>,
): Promise<{ readonly blobs: ReadonlyMap<string, Blob>; readonly missing: number }> {
  const blobs = new Map<string, Blob>();
  for (const photo of photos) {
    const bytes = files.get(photo.id);
    if (bytes === undefined || bytes.length !== photo.payload.bytes) continue;
    if ((await sha256Hex(bytes)) !== photo.payload.sha256) continue;
    blobs.set(photo.id, new Blob([bytes], { type: photo.payload.mime }));
  }
  return { blobs, missing: photos.length - blobs.size };
}
