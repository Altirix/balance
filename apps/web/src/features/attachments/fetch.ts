import { MAX_ATTACHMENT_BYTES, type AttachmentAddedPayload } from '@balance/schema';
import { downloadAttachment, type DownloadFn } from '../../api/attachments';
import { ApiError } from '../../api/client';
import { getDb, type BalanceDb } from '../../db/schema';
import { enforceCacheBound } from './cache';
import { sha256Hex } from './image';
import type { PhotoMeta } from './types';
import { asPhotoRow } from './types';

/** Why a photo is not on this device. `missing`: the server has no such file (404). */
export type FetchOutcome = 'ready' | 'missing' | 'error';

const inflight = new Map<string, Promise<FetchOutcome>>();

/** What the fetch needs to know about the photo: the facts of its `attachment.added` event. */
export interface RemotePhoto {
  id: string;
  groupId: string;
  ownerId: string;
  data: AttachmentAddedPayload;
}

export interface FetchDeps {
  db?: BalanceDb;
  download?: DownloadFn;
  now?: () => number;
}

async function run(photo: RemotePhoto, deps: FetchDeps): Promise<FetchOutcome> {
  const db = deps.db ?? getDb();
  const download = deps.download ?? downloadAttachment;
  const now = (deps.now ?? Date.now)();
  const group = await db.groups.get(photo.groupId);
  if (group === undefined) return 'error';
  let blob: Blob;
  try {
    blob = await download(photo.groupId, photo.id, {
      token: group.token,
      grant: group.grant ?? null,
    });
  } catch (error) {
    return error instanceof ApiError && error.kind === 'http' && error.status === 404
      ? 'missing'
      : 'error';
  }
  // Never trust the bytes: the type, the size, and the hash must match the event.
  if (
    blob.size < 1 ||
    blob.size > MAX_ATTACHMENT_BYTES ||
    blob.size !== photo.data.bytes ||
    (blob.type !== '' && blob.type !== photo.data.mime)
  ) {
    return 'error';
  }
  const digest = await sha256Hex(new Uint8Array(await blob.arrayBuffer()));
  if (digest !== photo.data.sha256) return 'error';
  const typed = blob.type === photo.data.mime ? blob : blob.slice(0, blob.size, photo.data.mime);

  await db.transaction('rw', ['groups', 'attachments', 'blobs'], async (tx) => {
    // The group may have been left while the file came in.
    if ((await tx.groups.get(photo.groupId)) === undefined) return;
    const old = asPhotoRow(await tx.attachments.get(photo.id));
    const existing = await tx.blobs.get(photo.id);
    await tx.blobs.put({
      attachment_id: photo.id,
      group_id: photo.groupId,
      state:
        existing?.state === 'queued'
          ? 'queued'
          : old === null || old.state === 'remote'
            ? 'remote'
            : 'uploaded',
      blob: typed,
    });
    if (old === null) {
      const data: PhotoMeta = {
        owner_type: photo.data.owner_type,
        mime: photo.data.mime,
        bytes: photo.data.bytes,
        width: photo.data.width,
        height: photo.data.height,
        sha256: photo.data.sha256,
        event_id: '',
        author_member_id: '',
        attempts: 0,
        retry_at: null,
        failure: null,
        notice: null,
        created_at: now,
        viewed_at: now,
      };
      await tx.attachments.put({
        id: photo.id,
        group_id: photo.groupId,
        owner_id: photo.ownerId,
        state: 'remote',
        data,
      });
    } else {
      await tx.attachments.put({ ...old, data: { ...old.data, viewed_at: now } });
    }
  });
  await enforceCacheBound(db, { keepId: photo.id, now });
  return 'ready';
}

/**
 * Loads a photo of another device on demand and stores it in `blobs` with its `group_id`. The
 * request carries the token in headers, never in the URL. One request for each photo at a time.
 * A 404 gives `missing` ("This photo is not available."), any other failure `error`.
 */
export function fetchPhoto(photo: RemotePhoto, deps: FetchDeps = {}): Promise<FetchOutcome> {
  const key = `${photo.groupId}/${photo.id}`;
  const busy = inflight.get(key);
  if (busy !== undefined) return busy;
  const job = run(photo, deps).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}
