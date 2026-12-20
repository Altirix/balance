import { saveEvent } from '../../sync/outbox';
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
import { buildEnvelope, type EventAuthor, eventOf } from '../../group/events';
import { isRecord } from '../../workers/owner-message';
import { prepareImage, sha256Hex, type PreparedImage } from './image';
import { looksLikePdf, preparePdf, type PreparedPdf } from './pdf-file';

// The photos of expenses and settlements on this device (docs/02 6b): an `attachments` row with
// the facts of each, and its file in `blobs`. `queue.ts` uploads them.

/**
 * `draft`: in a form not saved yet, not uploaded. `uploaded`: the server holds the file and
 * `attachment.added` is queued or stored. `failed`: refused for good. `remote`: another device's.
 */
const STATES = ['draft', 'queued', 'uploading', 'uploaded', 'failed', 'remote'] as const;
export type PhotoState = (typeof STATES)[number];

/** `quota` is only on photos an older app version failed for a full group: they now wait. */
export type PhotoFailure =
  'quota' | 'too_large' | 'unsupported' | 'invalid' | 'conflict' | 'rejected' | 'missing_file';

/** Why a queued photo waits for the host: no room for files on the server or in the group. */
export type PhotoNotice = 'instance_full' | 'group_full';

/** What `AttachmentRow.data` holds: the facts of `attachment.added`, and the upload state. */
export interface PhotoMeta extends Omit<AttachmentAddedPayload, 'owner_id'> {
  /** ID of `attachment.added`, made at pick time, so a retry is the same event. */
  event_id: string;
  author_member_id: string;
  attempts: number;
  /** Epoch ms before which the queue does not try again. */
  retry_at: number | null;
  failure: PhotoFailure | null;
  notice: PhotoNotice | null;
  /** Epoch ms of the pick, for order and the age of a draft. */
  created_at: number;
  /** Epoch ms the member last saw it, for the cache. */
  viewed_at: number;
}

export interface PhotoRow extends Omit<AttachmentRow, 'state' | 'data'> {
  state: PhotoState;
  data: PhotoMeta;
}

/** Times and sizes of the local photo store. */
export const PHOTO_STORE = {
  cacheBytes: 32 * 1024 * 1024,
  /** A draft whose form was never saved goes after this time. */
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

const isPhotoState = (state: string): state is PhotoState => STATES.some((s) => s === state);

/** The facts of a photo: rows of ours always have the event and the file's hash. */
const isPhotoMeta = (data: unknown): data is PhotoMeta =>
  isRecord(data) && typeof data.event_id === 'string' && typeof data.sha256 === 'string';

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

export function payloadOf(row: PhotoRow): AttachmentAddedPayload {
  const { owner_type, mime, bytes, width, height, sha256 } = row.data;
  return { owner_type, owner_id: row.owner_id, mime, bytes, width, height, sha256 };
}

/** The event ID is fixed at pick time, so a crash after the upload makes the same event, never two. */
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

export async function photoRowsOf(db: BalanceDb, ownerId: string): Promise<PhotoRow[]> {
  const rows = await db.attachments.select('owner_id', ownerId);
  return rows.map(asPhotoRow).filter((row) => row !== null);
}

export interface PhotoOwner {
  groupId: string;
  memberId: string;
  ownerType: AttachmentAddedPayload['owner_type'];
  ownerId: string;
}

/** A shrunk photo, or a PDF (a bill) kept as it came. */
export type PreparedFile = PreparedImage | PreparedPdf;

async function prepareFile(file: Blob): Promise<PreparedFile> {
  return (await looksLikePdf(file)) ? preparePdf(file) : prepareImage(file);
}

/**
 * Prepares a picked file and stores it, file and facts in one transaction, so it works offline
 * and survives a reload. A `draft` waits for `releaseDrafts`. Throws `ImageError` for a file that
 * is not a usable photo or PDF.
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

/** A photo of a backup zip, with the IDs of the new group (`NewGroupPlan.photos`). */
export interface RestoredPhoto {
  readonly groupId: string;
  readonly id: string;
  readonly eventId: string;
  readonly authorMemberId: string;
  readonly payload: AttachmentAddedPayload;
  /** Already checked against the size and hash of `payload`. */
  readonly blob: Blob;
}

/**
 * Stores the photos of a restore as `queued` for the upload queue, which then queues each
 * `attachment.added` with its fixed event ID. A photo already stored (a retried restore) stays.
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

async function draftsOf(db: BalanceDb, ownerId: string): Promise<string[]> {
  const rows = await db.attachments.select('owner_id', ownerId);
  return rows.filter((r) => r.state === 'draft').map((r) => r.id);
}

/** The owner is saved: its draft photos now wait for the upload. */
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

/** Changes one photo while it is in state `from` (any when absent). */
export function updatePhoto(
  db: BalanceDb,
  id: string,
  { state, data }: { state: PhotoState; data: Partial<PhotoMeta> },
  from?: PhotoState,
): Promise<void> {
  return db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || (from !== undefined && row.state !== from)) return;
    await tx.attachments.put({ ...row, state, data: { ...row.data, ...data } });
  });
}

export async function retryPhoto(db: BalanceDb, id: string): Promise<void> {
  const data = { failure: null, notice: null, attempts: 0, retry_at: null };
  await updatePhoto(db, id, { state: 'queued', data }, 'failed');
}

/**
 * A photo whose `attachment.added` is not queued yet leaves no trace. Otherwise
 * `attachment.removed` is queued (the server keeps the file 30 days for a rollback).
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
    const removed = eventOf(author, {
      entity_type: 'attachment',
      type: 'attachment.removed',
      id: attachmentId,
      version: record.version,
      payload: {},
    });
    await saveEvent(removed, db);
  }
  if (row !== null) await deleteRows(db, [attachmentId]);
}

/** The member saw a photo, for the cache order. Writes at most once for each `minAge`. */
export async function touchViewed(db: BalanceDb, id: string, now = Date.now(), minAge = 0) {
  await db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || now - row.data.viewed_at < minAge) return;
    await tx.attachments.put({ ...row, data: { ...row.data, viewed_at: now } });
  });
}

/**
 * Keeps local files under `PHOTO_STORE.cacheBytes`: the least recently viewed files the server
 * holds go first (rows stay, to load again). Never a file that waits for its upload, nor `keepId`
 * (on screen). Returns the number removed.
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

/** A photo with the facts of its `attachment.added` event. */
export interface RemotePhoto {
  id: string;
  groupId: string;
  ownerId: string;
  data: AttachmentAddedPayload;
}

/** `missing`: the server has no such file (404). */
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
 * Loads a photo that is not on this device and stores it. The token goes in headers, never the
 * URL. One request for each photo at a time.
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
