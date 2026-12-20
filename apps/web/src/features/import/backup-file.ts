import { MAX_BACKUP_FILE_BYTES, MAX_EXPORT_FILE_BYTES } from '@balance/schema';
import type { UploadFn } from '../../api/attachments';
import { getDeviceId } from '../../db/identity';
import type { OutboxRow } from '../../db/store';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { t } from '../../i18n';
import { sha256Hex } from '../attachments/image';
import { asPhotoRow, queueRestoredPhotos } from '../attachments/photos';
import { runUploadQueue } from '../attachments/queue';
import { looksLikeZip } from '../data-file/kind';
import {
  prepareImport,
  type ImportErrorCode,
  type ImportRefusal,
  type PreparedImport,
} from './backup-check';
import type { NewGroupPlan } from './backup-ids';
import { matchBackupPhotos, readBackupZip } from './backup-zip';
import { BUSY_WAIT_MS, sendDeps, syncOutbox, type Progress, type SendDeps } from './run';

// The file check and photo sending that both backup restores share: a new group, or this group.
const BYTES_PER_MB = 1024 * 1024;

/** The photo files of a backup zip that match the file, or null for a JSON file. */
export type BackupPhotos = Awaited<ReturnType<typeof matchBackupPhotos>> | null;

/** Sends the photos of a backup zip after the history; a sentence for those that did not all go. */
export async function sendPhotos(
  plan: Pick<NewGroupPlan, 'groupId' | 'photos'>,
  photos: BackupPhotos,
  onProgress: Progress,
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

function refusalText(refusal: ImportRefusal): string {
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

/** A backup that passed every check, with what both restores need from the file. */
export interface CheckedBackup {
  readonly prepared: PreparedImport;
  readonly photos: BackupPhotos;
  /** SHA-256 of the whole file, for `import.committed`. */
  readonly sha256: string;
  readonly deviceId: string;
}

/**
 * The one check of a picked backup, ZIP or JSON: the size limit of its kind before it is read,
 * then the whole log. A refusal comes as the sentence the screen shows.
 */
export async function checkBackupFile(file: File): Promise<CheckedBackup | { error: string }> {
  try {
    const checked = await readBackupFile(file);
    return 'code' in checked ? { error: refusalText(checked) } : checked;
  } catch {
    return { error: refusalText({ ok: false, code: 'invalid' }) };
  }
}

async function readBackupFile(file: File): Promise<CheckedBackup | ImportRefusal> {
  const zip = looksLikeZip(new Uint8Array(await file.slice(0, 4).arrayBuffer()));
  const limit = zip ? MAX_BACKUP_FILE_BYTES : MAX_EXPORT_FILE_BYTES;
  if (file.size > limit) return { ok: false, code: 'too-large', limit };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contents = zip
    ? await readBackupZip(bytes)
    : { ok: true as const, jsonText: new TextDecoder().decode(bytes), files: null };
  if (!contents.ok) return contents;
  const deviceId = await getDeviceId();
  const prepared = prepareImport(contents.jsonText, deviceId);
  if (!prepared.ok) return prepared;
  const photos = contents.files && (await matchBackupPhotos(prepared.photos, contents.files));
  return { prepared, photos, sha256: await sha256Hex(bytes), deviceId };
}

/** Where a restore stopped: changes the server refused for good, or no answer (`stalled`). */
export interface RestoreStop {
  readonly refused: number;
  readonly stalled: boolean;
  readonly code: string | null;
}

/** Why a restore did not finish: no answer, no rates on the server, or refused changes. */
export function restoreStoppedText(
  stop: RestoreStop,
  words: { readonly stalled: string; readonly refused: (count: number) => string },
): string {
  if (stop.stalled) return words.stalled;
  if (stop.code === RATE_UNAVAILABLE_CODE) return t.exportData.import.refusedRates;
  return words.refused(stop.refused);
}

/** Longest wait for a photo, in ms: the upload budget refills over a minute, so rate limits pass. */
const PHOTO_STALL_MS = 3 * 60 * 1000;

/** Stops of the upload queue that the restore waits out. The others wait for the background queue. */
const WAIT_OUT = new Set<string | null>(['rate', 'server', null]);

/**
 * What became of the photos: on the server with `attachment.added` confirmed, refused for good,
 * waiting for room on the server (they go once the host raises the limit), or still waiting.
 */
interface PhotoRestoreTally {
  readonly restored: number;
  readonly refused: number;
  readonly noRoom: number;
  readonly waiting: number;
}

interface PhotoRestoreDeps extends SendDeps {
  readonly upload?: UploadFn;
  readonly now?: () => number;
}

/** Wait before the next upload run: to the latest retry time when the queue stopped, else the soonest. */
function retryWait(
  rows: readonly (ReturnType<typeof asPhotoRow> | undefined)[],
  now: number,
  stopped: boolean,
): number {
  const times = rows.flatMap((row) =>
    row?.state === 'queued' && row.data.retry_at !== null ? [row.data.retry_at] : [],
  );
  if (times.length === 0) return BUSY_WAIT_MS;
  const at = stopped ? Math.max(...times) : Math.min(...times);
  return Math.max(BUSY_WAIT_MS, at - now);
}

/**
 * The photos of a backup restore, after the history: each file is stored here as a waiting photo
 * with the plan's IDs, and the upload queue sends it and its `attachment.added`. A retry stores
 * nothing twice. Photos the run cannot send stay queued for the app to send later.
 */
export async function restorePhotos(
  plan: Pick<NewGroupPlan, 'groupId' | 'photos'>,
  /** Checked photo files by the attachment ID of the file (`matchBackupPhotos`). */
  blobs: ReadonlyMap<string, Blob>,
  onProgress: Progress = () => {},
  deps: PhotoRestoreDeps = {},
): Promise<PhotoRestoreTally> {
  const send = sendDeps(deps);
  const { db, wait } = send;
  const photos = plan.photos.flatMap((p) => {
    const blob = blobs.get(p.sourceId);
    return blob === undefined ? [] : [{ ...p, groupId: plan.groupId, blob }];
  });
  const total = photos.length;
  if (total === 0) return { restored: 0, refused: 0, noRoom: 0, waiting: 0 };
  await queueRestoredPhotos(db, photos);
  const ids = new Set(photos.map((p) => p.id));
  const rows = async () => (await db.attachments.bulkGet([...ids])).map((row) => asPhotoRow(row));
  const states = async () => (await rows()).map((row) => row?.state ?? 'failed');
  const now = deps.now ?? Date.now;
  const queue = { db, now, ...(deps.upload ? { upload: deps.upload } : {}) };
  let done = -1;
  let progressAt = now();
  let stopped: string | null = null;
  for (;;) {
    const current = await states();
    const finished = current.filter((s) => s === 'uploaded' || s === 'failed').length;
    onProgress(finished, total);
    if (finished > done) [done, progressAt] = [finished, now()];
    if (finished === total || now() - progressAt > PHOTO_STALL_MS) break;
    const result = await runUploadQueue(plan.groupId, queue);
    stopped = result.stopped;
    // Offline, a full server or no access: the rest waits for the background queue.
    if (!WAIT_OUT.has(result.stopped)) break;
    if (result.uploaded + result.failed === 0 || result.stopped !== null) {
      await wait(retryWait(await rows(), now(), result.stopped !== null));
    }
  }
  const added = (row: OutboxRow) =>
    row.event.type === 'attachment.added' && ids.has(row.event.entity_id);
  const events = await syncOutbox(plan.groupId, { total, onProgress: () => {} }, send, added);
  const end = await rows();
  const count = (keep: (row: (typeof end)[number]) => boolean) => end.filter(keep).length;
  const refused = count((row) => (row?.state ?? 'failed') === 'failed') + events.refused;
  const restored = count((row) => row?.state === 'uploaded') - events.refused - events.waiting;
  // The queue stops at the first photo the full group refuses: the rest wait for the same room.
  const groupFull = stopped === 'group_full';
  const noRoom = count(
    (row) => row?.state === 'queued' && (groupFull || row.data.notice === 'group_full'),
  );
  return { restored, refused, noRoom, waiting: total - restored - refused - noRoom };
}
