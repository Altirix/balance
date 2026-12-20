import type { ProjectionState } from '@balance/core';
import {
  BACKUP_FILE_EXTENSIONS,
  BACKUP_FILES_DIR,
  BACKUP_JSON_NAME,
  type AttachmentAddedPayload,
} from '@balance/schema';
import { downloadAttachment, type DownloadFn } from '../../api/attachments';
import { groupAuth } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/store';
import { sha256Hex } from '../attachments/image';
import { buildExportResult, loadExportInput } from './json';

/*
 * The backup zip (F13): the JSON export as `balance.json`, and under `files/` the file of each
 * photo the group still shows, named by attachment ID. The zip code loads only when used.
 */

/** Photos are compressed already, so only the JSON is deflated. */
const JSON_DEFLATE_LEVEL = 6;

export function backupFileName(id: string, mime: AttachmentAddedPayload['mime']): string {
  return `${BACKUP_FILES_DIR}${id}.${BACKUP_FILE_EXTENSIONS[mime]}`;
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
interface BackupDeps {
  readonly db?: BalanceDb;
  readonly download?: DownloadFn;
  readonly now?: Date;
  readonly onProgress?: (done: number, total: number) => void;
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
 * The backup zip of a group: the JSON export (`attachments.mode` `files`) and every photo file it
 * can get. `missing` counts photos whose file is neither here nor on the server.
 */
export async function buildBackupZip(groupId: string, deps: BackupDeps = {}) {
  const db = deps.db ?? getDb();
  const download = deps.download ?? downloadAttachment;
  const input = await loadExportInput(groupId, deps.now ?? new Date(), db);
  const { file, state } = buildExportResult({ ...input, attachmentsMode: 'files' });
  const records = livePhotoRecords(state);
  const { zipSync, strToU8 } = await import('fflate');
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    [BACKUP_JSON_NAME]: [strToU8(JSON.stringify(file, null, 2)), { level: JSON_DEFLATE_LEVEL }],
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
