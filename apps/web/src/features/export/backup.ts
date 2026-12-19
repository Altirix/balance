import type { ProjectionState } from '@balance/core';
import {
  BACKUP_FILE_EXTENSIONS,
  BACKUP_FILES_DIR,
  BACKUP_JSON_NAME,
  MAX_BACKUP_FILE_BYTES,
  MAX_EXPORT_EVENTS,
  MAX_EXPORT_FILE_BYTES,
  maxAttachmentBytes,
  AttachmentMime,
  type AttachmentAddedPayload,
} from '@balance/schema';
import { downloadAttachment, type DownloadFn } from '../../api/attachments';
import { groupAuth } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { sha256Hex } from '../attachments/image';
import { buildExportResult, loadExportInput } from './json';
import type { ImportRefusal, LivePhoto } from './restore';
import { looksLikeZip } from '../data-file/kind';

export { looksLikeZip };

/*
 * The backup zip (F13): the JSON export as `balance.json`, and the file of each photo that the
 * group still shows under `files/`, named by attachment ID. A restore reads both and uploads the
 * photos again. The zip code loads only when a backup is made or read.
 */

/** Spaces of indent in the JSON inside the zip, the same as the JSON download. */
const JSON_INDENT = 2;

/** Deflate level of the JSON. Photos are compressed already, so they are stored as they are. */
const JSON_DEFLATE_LEVEL = 6;

/** Name of a photo file in the zip. */
export function backupFileName(id: string, mime: AttachmentAddedPayload['mime']): string {
  return `${BACKUP_FILES_DIR}${id}.${BACKUP_FILE_EXTENSIONS[mime]}`;
}

/** The attachment ID and extension of a photo file name, or null for any other entry. */
const PHOTO_NAME = new RegExp(
  `^${BACKUP_FILES_DIR}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(${Object.values(
    BACKUP_FILE_EXTENSIONS,
  ).join('|')})$`,
);

/** Type of each file extension in the zip. */
const MIME_OF_EXTENSION = new Map<string, AttachmentMime>(
  AttachmentMime.options.map((mime) => [BACKUP_FILE_EXTENSIONS[mime], mime]),
);

/** Largest size of a photo or PDF file of the zip, by its name, or null for any other entry. */
function fileLimit(name: string): number | null {
  const ext = PHOTO_NAME.exec(name)?.[2];
  const mime = ext === undefined ? undefined : MIME_OF_EXTENSION.get(ext);
  return mime === undefined ? null : maxAttachmentBytes(mime);
}

/** The photos that the group shows now: not removed, and their expense or payment not deleted. */
export function livePhotoRecords(state: ProjectionState) {
  return Object.values(state.attachments).filter((record) => {
    if (record.removed) return false;
    const { owner_type: type, owner_id: id } = record.data;
    const owner = type === 'expense' ? state.expenses[id] : state.settlements[id];
    return owner !== undefined && !owner.deleted;
  });
}

/** Seams of the backup export. Production values are the defaults; tests pass fakes. */
export interface BackupDeps {
  readonly db?: BalanceDb;
  readonly download?: DownloadFn;
  readonly now?: Date;
  /** Called after each photo, with the count done and the total. */
  readonly onProgress?: (done: number, total: number) => void;
}

/** A finished backup zip and what is in it. */
export interface BackupResult {
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Photos whose file is in the zip. */
  readonly photos: number;
  /** Photos that are in the history but whose file could not be had (not here, server refused). */
  readonly missing: number;
}

/** The file of one photo: the copy on this device, or the server's. Null when neither is good. */
async function photoBytes(
  groupId: string,
  id: string,
  payload: AttachmentAddedPayload,
  deps: { db: BalanceDb; download: DownloadFn },
): Promise<Uint8Array | null> {
  const local = await deps.db.blobs.get(id);
  let blob = local?.blob ?? null;
  if (blob === null) {
    const group = await deps.db.groups.get(groupId);
    if (group === undefined) return null;
    blob = await deps.download(groupId, id, groupAuth(group)).catch(() => null);
  }
  if (blob === null || blob.size !== payload.bytes) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return (await sha256Hex(bytes)) === payload.sha256 ? bytes : null;
}

/**
 * Makes the backup zip of a group on this device: the JSON export (with `attachments.mode`
 * `files`) and every photo file it can get. A photo whose file is neither here nor on the server
 * is left out and counted; the JSON still has its details, as in a JSON download.
 */
export async function buildBackupZip(
  groupId: string,
  deps: BackupDeps = {},
): Promise<BackupResult> {
  const db = deps.db ?? getDb();
  const download = deps.download ?? downloadAttachment;
  const input = await loadExportInput(groupId, deps.now ?? new Date(), db);
  const { file, state } = buildExportResult({ ...input, attachmentsMode: 'files' });
  const records = livePhotoRecords(state);
  const { zipSync, strToU8 } = await import('fflate');
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    [BACKUP_JSON_NAME]: [
      strToU8(JSON.stringify(file, null, JSON_INDENT)),
      { level: JSON_DEFLATE_LEVEL },
    ],
  };
  let photos = 0;
  for (const [index, record] of records.entries()) {
    const bytes = await photoBytes(groupId, record.id, record.data, { db, download });
    if (bytes !== null) {
      entries[backupFileName(record.id, record.data.mime)] = [bytes, { level: 0 }];
      photos += 1;
    }
    deps.onProgress?.(index + 1, records.length);
  }
  return { bytes: zipSync(entries), photos, missing: records.length - photos };
}

/** What a backup zip holds, before any check of the JSON. */
export interface BackupContents {
  readonly ok: true;
  readonly jsonText: string;
  readonly jsonBytes: number;
  /** Photo files by attachment ID. Their bytes are not checked yet. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
}

/**
 * Most bytes that unpacking a backup zip may hold in memory: a full zip of stored photos and the
 * largest JSON, which deflates well. Sizes are those the zip declares; fflate never writes more.
 */
const MAX_BACKUP_UNPACKED_BYTES = MAX_BACKUP_FILE_BYTES + MAX_EXPORT_FILE_BYTES;

/** Most entries of a backup zip: `balance.json` and one photo for each event at most. */
const MAX_BACKUP_ENTRIES = 1 + MAX_EXPORT_EVENTS;

/** What fflate tells about one entry before it unpacks it. */
interface ZipEntryInfo {
  readonly name: string;
  /** Bytes in the zip. A stored entry is copied at this length, whatever it declares. */
  readonly size: number;
  /** Bytes once unpacked, as declared. A deflated entry is never unpacked past it. */
  readonly originalSize: number;
}

/** Bytes an entry takes in memory once read. */
const entryBytes = (entry: ZipEntryInfo) => Math.max(entry.size, entry.originalSize);

/** Largest size of an entry that is read: `balance.json` or a photo file. -1 for any other. */
function entryLimit(name: string): number {
  return name === BACKUP_JSON_NAME ? MAX_EXPORT_FILE_BYTES : (fileLimit(name) ?? -1);
}

/** True when an entry is read: a known name, within its own limit. */
const wanted = (entry: ZipEntryInfo) => entryBytes(entry) <= entryLimit(entry.name);

/**
 * Throws when the entries that would be read do not fit in memory together, or the zip has too
 * many entries. Reads only the central directory: no entry is unpacked, so a zip bomb (many
 * entries, or entries that share their data) is refused before any memory is used for it.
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
 * Unpacks a backup zip. Only `balance.json` and the photo files are read, and each only when the
 * size it declares is within its limit, so a crafted zip cannot fill the memory. Every other
 * entry is skipped, and a zip whose entries add up to more than the memory bound is refused
 * before anything is unpacked. Refuses a file that is not a zip, or holds no `balance.json`.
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

/**
 * The photo files of a zip that match the photos of the file: same type (by extension), size,
 * and SHA-256. A photo with no such file is missing and will not come back.
 */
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
