import { newId, type AttachmentAddedPayload } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { saveEvent } from '../expenses/save';
import { DRAFT_MAX_AGE_MS } from './constants';
import { buildAttachmentRemoved } from './events';
import { prepareImage, type PreparedImage } from './image';
import { asPhotoRow, type PhotoMeta, type PhotoRow, type PhotoState } from './types';

/** Who acts and on what. */
export interface PhotoOwner {
  groupId: string;
  memberId: string;
  ownerType: AttachmentAddedPayload['owner_type'];
  ownerId: string;
}

/** Every photo row of one owner (expense or settlement) on this device. */
export async function photoRowsOf(db: BalanceDb, ownerId: string): Promise<PhotoRow[]> {
  const rows = await db.attachments.where('owner_id').equals(ownerId).toArray();
  return rows.flatMap((r) => {
    const row = asPhotoRow(r);
    return row === null ? [] : [row];
  });
}

/**
 * Prepares a picked file and stores the result at once: the file in `blobs` and the facts in
 * `attachments`, in one transaction, so it works offline and survives a reload. `draft` is for a
 * form whose expense is not saved yet; the photo waits until `releaseDrafts`. Throws `ImageError`
 * when the file is not a usable photo; nothing is stored then.
 */
export async function addPhoto(
  owner: PhotoOwner,
  file: Blob,
  options: {
    draft: boolean;
    db?: BalanceDb;
    prepare?: (f: Blob) => Promise<PreparedImage>;
    now?: () => number;
    /** The ID of the new photo, when the caller names it first (a receipt picture). */
    id?: string;
  },
): Promise<PhotoRow> {
  const db = options.db ?? getDb();
  const prepare = options.prepare ?? prepareImage;
  const prepared = await prepare(file);
  const id = options.id ?? newId();
  const now = (options.now ?? Date.now)();
  const data: PhotoMeta = {
    owner_type: owner.ownerType,
    mime: prepared.mime,
    bytes: prepared.bytes,
    width: prepared.width,
    height: prepared.height,
    sha256: prepared.sha256,
    event_id: newId(),
    author_member_id: owner.memberId,
    attempts: 0,
    retry_at: null,
    failure: null,
    notice: null,
    created_at: now,
    viewed_at: now,
  };
  const state: PhotoState = options.draft ? 'draft' : 'queued';
  await db.transaction('rw', ['attachments', 'blobs', 'groups'], async (tx) => {
    // The group may have been left while the file was prepared.
    if ((await tx.groups.get(owner.groupId)) === undefined) throw new Error('Unknown group');
    await tx.blobs.put({
      attachment_id: id,
      group_id: owner.groupId,
      state: 'queued',
      blob: prepared.blob,
    });
    await tx.attachments.put({
      id,
      group_id: owner.groupId,
      owner_id: owner.ownerId,
      state,
      data,
    });
  });
  return { id, group_id: owner.groupId, owner_id: owner.ownerId, state, data };
}

/** The expense is saved: its draft photos now wait for the upload. */
export async function releaseDrafts(db: BalanceDb, ownerId: string): Promise<number> {
  return db.transaction('rw', ['attachments'], async (tx) => {
    return tx.attachments
      .where('owner_id')
      .equals(ownerId)
      .and((r) => r.state === 'draft')
      .modify({ state: 'queued' });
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
  const rows = await db.attachments
    .where('owner_id')
    .equals(ownerId)
    .and((r) => r.state === 'draft')
    .primaryKeys();
  await deleteRows(db, rows);
}

/** Drop draft photos of a group that nobody saved (a closed tab or a crash). */
export async function purgeOldDrafts(
  db: BalanceDb,
  groupId: string,
  now: number = Date.now(),
): Promise<void> {
  const old: string[] = [];
  await db.attachments
    .where('group_id')
    .equals(groupId)
    .each((r) => {
      const row = asPhotoRow(r);
      if (row?.state === 'draft' && now - row.data.created_at > DRAFT_MAX_AGE_MS) old.push(row.id);
    });
  if (old.length > 0) await deleteRows(db, old);
}

/** Try a failed photo again. */
export async function retryPhoto(db: BalanceDb, id: string): Promise<void> {
  await db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row?.state !== 'failed') return;
    await tx.attachments.put({
      ...row,
      state: 'queued',
      data: { ...row.data, failure: null, notice: null, attempts: 0, retry_at: null },
    });
  });
}

/**
 * Remove a photo. A photo whose `attachment.added` event is not queued yet leaves no trace: its
 * rows go and nothing is sent. Otherwise the app queues `attachment.removed` (the file stays on the
 * server, so a rollback can bring it back) and drops the local copy.
 */
export async function removePhoto(
  who: { groupId: string; memberId: string },
  attachmentId: string,
  record: { version: number } | null,
  db: BalanceDb = getDb(),
): Promise<void> {
  const row = asPhotoRow(await db.attachments.get(attachmentId));
  if (row !== null && row.state !== 'uploaded' && row.state !== 'remote') {
    await deleteRows(db, [attachmentId]);
    return;
  }
  if (record === null) {
    if (row !== null) await deleteRows(db, [attachmentId]);
    return;
  }
  const deviceId = await getDeviceId(db);
  await saveEvent(
    buildAttachmentRemoved(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      attachmentId,
      record.version,
    ),
    db,
  );
  if (row !== null) await deleteRows(db, [attachmentId]);
}

/** Note that the member saw a photo, for the cache order. Writes at most once for each `minAge`. */
export async function touchViewed(
  db: BalanceDb,
  id: string,
  now: number = Date.now(),
  minAge = 0,
): Promise<void> {
  await db.transaction('rw', ['attachments'], async (tx) => {
    const row = asPhotoRow(await tx.attachments.get(id));
    if (row === null || now - row.data.viewed_at < minAge) return;
    await tx.attachments.put({ ...row, data: { ...row.data, viewed_at: now } });
  });
}
