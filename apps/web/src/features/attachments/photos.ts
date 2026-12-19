import {
  ClientEvent,
  maxAttachmentBytes,
  newId,
  type AttachmentAddedPayload,
} from '@balance/schema';
import { downloadAttachment, type DownloadFn } from '../../api/attachments';
import { ApiError, groupAuth } from '../../api/client';
import { getDeviceId } from '../../db/identity';
import { getDb, type AttachmentRow, type BalanceDb } from '../../db/store';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';
import { isRecord } from '../../workers/owner-message';
import { saveEvent } from '../expenses/save';
import { prepareImage, sha256Hex, type PreparedImage } from './image';
import { looksLikePdf, preparePdf, type PreparedPdf } from './pdf-file';

/*
 * The photos of expenses and settlements on this device (docs/02 section 6b): one `attachments`
 * row with the facts of each photo, and its file in `blobs`. The upload queue (`queue.ts`) sends
 * them; this file adds, removes, fetches and caches them.
 */

/**
 * Local state of one photo.
 * - `draft`: picked in a form that is not saved yet. It does not upload.
 * - `queued`: waits for the upload (offline, a retry delay, or its turn).
 * - `uploading`: the PUT is in flight.
 * - `uploaded`: the server holds the file and `attachment.added` is queued or stored.
 * - `failed`: the server refused it for good; the member can retry or remove it.
 * - `remote`: a photo of another device, fetched on demand.
 */
export type PhotoState = 'draft' | 'queued' | 'uploading' | 'uploaded' | 'failed' | 'remote';
const STATES: ReadonlySet<string> = new Set<PhotoState>([
  'draft',
  'queued',
  'uploading',
  'uploaded',
  'failed',
  'remote',
]);

/**
 * Why an upload failed for good. The screen maps it to a message. `quota` is only on photos that
 * an older app version failed for a full group: the queue now keeps those waiting.
 */
export type PhotoFailure =
  'quota' | 'too_large' | 'unsupported' | 'invalid' | 'conflict' | 'rejected' | 'missing_file';

/** Why a queued photo waits for the host: the server or the group has no room for files. */
export type PhotoNotice = 'instance_full' | 'group_full';

/** What `AttachmentRow.data` holds: the facts of `attachment.added`, and the upload state. */
export interface PhotoMeta extends Omit<AttachmentAddedPayload, 'owner_id'> {
  /** ID of `attachment.added`, made at pick time, so a retry is the same event. */
  event_id: string;
  author_member_id: string;
  /** Upload tries so far, for the backoff. */
  attempts: number;
  /** Epoch ms before which the queue does not try again, or null. */
  retry_at: number | null;
  failure: PhotoFailure | null;
  /** Why a queued photo still waits, when it is not only offline. */
  notice: PhotoNotice | null;
  /** Epoch ms of the pick, for order and for the age of a draft. */
  created_at: number;
  /** Epoch ms of the last time the member saw the photo, for the cache. */
  viewed_at: number;
}

export interface PhotoRow extends Omit<AttachmentRow, 'state' | 'data'> {
  state: PhotoState;
  data: PhotoMeta;
}

/** Times and sizes of the local photo store. */
export const PHOTO_STORE = {
  /** Most bytes of files kept on this device. Past it, viewed files the server holds go first. */
  cacheBytes: 32 * 1024 * 1024,
  /** A photo picked in a form that was never saved is removed after this time. */
  draftMaxAgeMs: 24 * 60 * 60 * 1000,
  /** A photo counts as viewed again only after this time, so the list does not write often. */
  viewedTouchMs: 60 * 60 * 1000,
};

/** The typed row, or null for a row that is not one of ours (an old or broken row). */
export function asPhotoRow(row: AttachmentRow | undefined): PhotoRow | null {
  if (row === undefined) return null;
  const { state, data } = row;
  return isPhotoState(state) && isPhotoMeta(data) ? { ...row, state, data } : null;
}

const isPhotoState = (state: string): state is PhotoState => STATES.has(state);

/** The facts of a photo: rows of ours always have the event and the file's hash. */
const isPhotoMeta = (data: unknown): data is PhotoMeta =>
  isRecord(data) && typeof data.event_id === 'string' && typeof data.sha256 === 'string';

/** Fresh upload state for the facts of a photo. */
function metaOf(
  facts: Omit<AttachmentAddedPayload, 'owner_id'>,
  eventId: string,
  authorMemberId: string,
  now: number,
): PhotoMeta {
  const { owner_type, mime, bytes, width, height, sha256 } = facts;
  return {
    ...{ owner_type, mime, bytes, width, height, sha256 },
    event_id: eventId,
    author_member_id: authorMemberId,
    attempts: 0,
    retry_at: null,
    failure: null,
    notice: null,
    created_at: now,
    viewed_at: now,
  };
}

/** The `attachment.added` payload of a stored photo. */
export function payloadOf(row: PhotoRow): AttachmentAddedPayload {
  const { owner_type, mime, bytes, width, height, sha256 } = row.data;
  return { owner_type, owner_id: row.owner_id, mime, bytes, width, height, sha256 };
}

/**
 * `attachment.added`: the file is on the server. Its ID is fixed at pick time, so a crash between
 * the upload and the outbox write makes the same event on the next run, never two.
 */
export function buildAttachmentAdded(
  author: EventAuthor,
  attachmentId: string,
  eventId: string,
  payload: AttachmentAddedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, attachmentId, 0),
    id: eventId,
    type: 'attachment.added',
    entity_type: 'attachment',
    payload,
  });
}

/** Every photo row of one owner (expense or settlement) on this device. */
export async function photoRowsOf(db: BalanceDb, ownerId: string): Promise<PhotoRow[]> {
  const rows = await db.attachments.select('owner_id', ownerId);
  return rows.map(asPhotoRow).filter((row) => row !== null);
}

/** Who acts and on what. */
export interface PhotoOwner {
  groupId: string;
  memberId: string;
  ownerType: AttachmentAddedPayload['owner_type'];
  ownerId: string;
}

/** A picked file ready to store: a shrunk photo, or a PDF kept as it came. */
export type PreparedFile = PreparedImage | PreparedPdf;

/** A PDF (a bill) is checked and kept as it came; anything else is prepared as a photo. */
async function prepareFile(file: Blob): Promise<PreparedFile> {
  return (await looksLikePdf(file)) ? preparePdf(file) : prepareImage(file);
}

/**
 * Prepares a picked file and stores it at once, file and facts in one transaction, so it works
 * offline and survives a reload. A `draft` waits for `releaseDrafts` (its form is not saved
 * yet). Throws `ImageError` when the file is not a usable photo or PDF; nothing is stored then.
 */
export async function addPhoto(
  owner: PhotoOwner,
  file: Blob,
  options: {
    draft: boolean;
    db?: BalanceDb;
    prepare?: (f: Blob) => Promise<PreparedFile>;
    now?: () => number;
    /** The ID of the new photo, when the caller names it first (a receipt picture). */
    id?: string;
  },
): Promise<PhotoRow> {
  const db = options.db ?? getDb();
  const prepared = await (options.prepare ?? prepareFile)(file);
  const row: PhotoRow = {
    id: options.id ?? newId(),
    group_id: owner.groupId,
    owner_id: owner.ownerId,
    state: options.draft ? 'draft' : 'queued',
    data: metaOf(
      { ...prepared, owner_type: owner.ownerType },
      newId(),
      owner.memberId,
      (options.now ?? Date.now)(),
    ),
  };
  await db.transaction('rw', ['attachments', 'blobs', 'groups'], async (tx) => {
    // The group may have been left while the file was prepared.
    if ((await tx.groups.get(owner.groupId)) === undefined) throw new Error('Unknown group');
    await tx.blobs.put({
      attachment_id: row.id,
      group_id: row.group_id,
      state: 'queued',
      blob: prepared.blob,
    });
    await tx.attachments.put(row);
  });
  return row;
}

/** A photo of a backup zip, with the IDs of the new group (`ImportPlan.photos`). */
export interface RestoredPhoto {
  readonly groupId: string;
  readonly id: string;
  readonly eventId: string;
  readonly authorMemberId: string;
  readonly payload: AttachmentAddedPayload;
  /** The file, already checked against the size and hash of `payload`. */
  readonly blob: Blob;
}

/**
 * Stores the photos of a restore as `queued`, files and facts in one transaction, so the upload
 * queue sends each file and then queues its `attachment.added` with the fixed event ID. A photo
 * that is already stored (a retry of the same restore) stays as it is.
 */
export async function queueRestoredPhotos(
  db: BalanceDb,
  photos: readonly RestoredPhoto[],
  now: number = Date.now(),
): Promise<void> {
  await db.transaction('rw', ['attachments', 'blobs'], async (tx) => {
    const known = new Set(
      (await tx.attachments.bulkGet(photos.map((p) => p.id))).flatMap((r) => (r ? [r.id] : [])),
    );
    const fresh = photos.filter((p) => !known.has(p.id));
    await tx.blobs.bulkPut(
      fresh.map((p) => ({
        attachment_id: p.id,
        group_id: p.groupId,
        state: 'queued' as const,
        blob: p.blob,
      })),
    );
    // In log order: the queue sends the oldest `created_at` first.
    await tx.attachments.bulkPut(
      fresh.map((p, i): PhotoRow => ({
        id: p.id,
        group_id: p.groupId,
        owner_id: p.payload.owner_id,
        state: 'queued',
        data: metaOf(p.payload, p.eventId, p.authorMemberId, now + i),
      })),
    );
  });
}

/** The IDs of the draft photos of an owner. */
async function draftsOf(db: BalanceDb, ownerId: string): Promise<string[]> {
  const rows = await db.attachments.select('owner_id', ownerId);
  return rows.filter((r) => r.state === 'draft').map((r) => r.id);
}

/** The expense is saved: its draft photos now wait for the upload. */
export function releaseDrafts(db: BalanceDb, ownerId: string): Promise<number> {
  return db.transaction('rw', ['attachments'], async (tx) => {
    const ids = await draftsOf(tx, ownerId);
    for (const id of ids) await tx.attachments.update(id, { state: 'queued' });
    return ids.length;
  });
}

async function deleteRows(db: BalanceDb, ids: string[]): Promise<void> {
  await db.transaction('rw', ['attachments', 'blobs'], async (tx) => {
    await tx.attachments.bulkDelete(ids);
    await tx.blobs.bulkDelete(ids);
  });
}

/** The form was left without saving: drop its draft photos. */
export async function discardDrafts(db: BalanceDb, ownerId: string): Promise<void> {
  await deleteRows(db, await draftsOf(db, ownerId));
}

/** Drop draft photos of a group that nobody saved (a closed tab or a crash). */
export async function purgeOldDrafts(db: BalanceDb, groupId: string, now = Date.now()) {
  const rows = (await db.attachments.select('group_id', groupId)).map(asPhotoRow);
  const old = rows.flatMap((r) =>
    r?.state === 'draft' && now - r.data.created_at > PHOTO_STORE.draftMaxAgeMs ? [r.id] : [],
  );
  if (old.length > 0) await deleteRows(db, old);
}

/**
 * Changes one photo in a transaction, only while it is in state `from` (any state when absent).
 * Returns the new row, or null when the photo is gone or in another state.
 */
export function updatePhoto(
  db: BalanceDb,
  id: string,
  change: (row: PhotoRow) => Partial<Omit<PhotoRow, 'data'>> & { data?: Partial<PhotoMeta> },
  from?: PhotoState,
): Promise<PhotoRow | null> {
  return db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || (from !== undefined && row.state !== from)) return null;
    const { data, ...rest } = change(row);
    const next: PhotoRow = { ...row, ...rest, data: { ...row.data, ...data } };
    await tx.attachments.put(next);
    return next;
  });
}

/** Try a failed photo again. */
export async function retryPhoto(db: BalanceDb, id: string): Promise<void> {
  await updatePhoto(
    db,
    id,
    () => ({
      state: 'queued',
      data: { failure: null, notice: null, attempts: 0, retry_at: null },
    }),
    'failed',
  );
}

/**
 * Remove a photo. One whose `attachment.added` is not queued yet leaves no trace: its rows go
 * and nothing is sent. Otherwise `attachment.removed` is queued (the server stops serving the
 * file and keeps it 30 days, so a rollback in that time can bring it back) and the local copy goes.
 */
export async function removePhoto(
  who: { groupId: string; memberId: string },
  attachmentId: string,
  record: { version: number } | null,
  db: BalanceDb = getDb(),
): Promise<void> {
  const row = asPhotoRow(await db.attachments.get(attachmentId));
  const sent = row === null || row.state === 'uploaded' || row.state === 'remote';
  if (sent && record !== null) {
    const author = {
      groupId: who.groupId,
      deviceId: await getDeviceId(db),
      authorMemberId: who.memberId,
    };
    const removed = {
      ...buildEnvelope(author, attachmentId, record.version),
      type: 'attachment.removed',
      entity_type: 'attachment',
      payload: {},
    };
    await saveEvent(ClientEvent.parse(removed), db);
  }
  if (row !== null) await deleteRows(db, [attachmentId]);
}

/** Note that the member saw a photo, for the cache order. Writes at most once for each `minAge`. */
export async function touchViewed(db: BalanceDb, id: string, now = Date.now(), minAge = 0) {
  await db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || now - row.data.viewed_at < minAge) return;
    await tx.attachments.put({ ...row, data: { ...row.data, viewed_at: now } });
  });
}

/**
 * Keeps the local files under `PHOTO_STORE.cacheBytes`: the least recently viewed files that the
 * server holds (`uploaded`, `remote`) go first, and their rows stay, so they load again on demand.
 * A file that waits for its upload, and `keepId` (on screen now), are never removed. Returns the
 * number of files removed.
 */
export function enforceCacheBound(
  db: BalanceDb,
  options: { maxBytes?: number; keepId?: string } = {},
): Promise<number> {
  const max = options.maxBytes ?? PHOTO_STORE.cacheBytes;
  return db.transaction('rw', ['blobs', 'attachments'], async (tx) => {
    const blobs = await tx.blobs.toArray();
    let total = blobs.reduce((sum, b) => sum + b.blob.size, 0);
    if (total <= max) return 0;
    const evictable = blobs.filter((b) => b.state === 'uploaded' || b.state === 'remote');
    const rows = await tx.attachments.bulkGet(evictable.map((b) => b.attachment_id));
    const viewed = evictable.map((b, i) => ({ b, at: asPhotoRow(rows[i])?.data.viewed_at ?? 0 }));
    const gone: string[] = [];
    for (const { b } of viewed.sort((x, y) => x.at - y.at)) {
      if (total <= max) break;
      if (b.attachment_id === options.keepId) continue;
      total -= b.blob.size;
      gone.push(b.attachment_id);
    }
    await tx.blobs.bulkDelete(gone);
    return gone.length;
  });
}

/** What the fetch needs to know about a photo: the facts of its `attachment.added` event. */
export interface RemotePhoto {
  id: string;
  groupId: string;
  ownerId: string;
  data: AttachmentAddedPayload;
}

/** Why a photo is not on this device. `missing`: the server has no such file (404). */
export type FetchOutcome = 'ready' | 'missing' | 'error';

const inflight = new Map<string, Promise<FetchOutcome>>();

async function download(photo: RemotePhoto, db: BalanceDb, get: DownloadFn) {
  const group = await db.groups.get(photo.groupId);
  if (group === undefined) return 'error';
  try {
    return await get(photo.groupId, photo.id, groupAuth(group));
  } catch (error) {
    const missing = error instanceof ApiError && error.kind === 'http' && error.status === 404;
    return missing ? 'missing' : 'error';
  }
}

async function fetchAndStore(
  photo: RemotePhoto,
  deps: { db?: BalanceDb; download?: DownloadFn; now?: () => number },
): Promise<FetchOutcome> {
  const db = deps.db ?? getDb();
  const now = (deps.now ?? Date.now)();
  const blob = await download(photo, db, deps.download ?? downloadAttachment);
  if (typeof blob === 'string') return blob;
  // Never trust the bytes: the type, the size, and the hash must match the event.
  const { mime, bytes, sha256 } = photo.data;
  const typeOk = blob.type === '' || blob.type === mime;
  if (!typeOk || blob.size < 1 || blob.size > maxAttachmentBytes(mime) || blob.size !== bytes) {
    return 'error';
  }
  if ((await sha256Hex(new Uint8Array(await blob.arrayBuffer()))) !== sha256) return 'error';
  const typed = blob.type === mime ? blob : blob.slice(0, blob.size, mime);

  await db.transaction('rw', ['groups', 'attachments', 'blobs'], async (tx) => {
    // The group may have been left while the file came in.
    if ((await tx.groups.get(photo.groupId)) === undefined) return;
    const old = asPhotoRow(await tx.attachments.get(photo.id));
    const queued = (await tx.blobs.get(photo.id))?.state === 'queued';
    const ours = old !== null && old.state !== 'remote';
    await tx.blobs.put({
      attachment_id: photo.id,
      group_id: photo.groupId,
      state: queued ? 'queued' : ours ? 'uploaded' : 'remote',
      blob: typed,
    });
    await tx.attachments.put(
      old === null
        ? {
            id: photo.id,
            group_id: photo.groupId,
            owner_id: photo.ownerId,
            state: 'remote',
            data: metaOf(photo.data, '', '', now),
          }
        : { ...old, data: { ...old.data, viewed_at: now } },
    );
  });
  await enforceCacheBound(db, { keepId: photo.id });
  return 'ready';
}

/**
 * Loads a photo of another device on demand and stores it with its `group_id`. The request
 * carries the token in headers, never in the URL. One request for each photo at a time.
 */
export function fetchPhoto(
  photo: RemotePhoto,
  deps: Parameters<typeof fetchAndStore>[1] = {},
): Promise<FetchOutcome> {
  const key = `${photo.groupId}/${photo.id}`;
  const job = inflight.get(key) ?? fetchAndStore(photo, deps).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}
