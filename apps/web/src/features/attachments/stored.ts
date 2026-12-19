import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { downloadBlob, fileNamePart } from '../export/download';
import {
  PHOTO_STORE,
  asPhotoRow,
  discardDrafts,
  photoRowsOf,
  retryPhoto,
  touchViewed,
  type PhotoMeta,
  type PhotoRow,
} from './photos';
import { kickUploads } from './queue';

/*
 * The photos of this device as the screens read and change them: live reads of the local store,
 * and the actions of the photo row. The screens never open the database themselves.
 */

/** The photo rows of one expense or settlement on this device, live. Empty while they load. */
export function useOwnerPhotoRows(ownerId: string): PhotoRow[] {
  const db = getDb();
  return useLiveQuery(() => photoRowsOf(db, ownerId), [db, ownerId], []);
}

/** The file of a photo on this device, live: undefined while it is read, null when it is not here. */
export function useStoredFile(id: string): Blob | null | undefined {
  const db = getDb();
  const row = useLiveQuery(async () => (await db.blobs.get(id)) ?? null, [id, db], undefined);
  return row === undefined ? undefined : (row?.blob ?? null);
}

/** The member saw the photo now: the cache keeps it longer. Never fails. */
export function markPhotoViewed(id: string): void {
  touchViewed(getDb(), id, Date.now(), PHOTO_STORE.viewedTouchMs).catch(() => undefined);
}

/** Drops the draft photos of a form that was left unsaved. Never fails. */
export function dropDraftPhotos(ownerId: string): void {
  discardDrafts(getDb(), ownerId).catch(() => undefined);
}

/** "Try again" on a failed upload: the photo waits in the queue again, and the queue runs. */
export async function retryUpload(groupId: string, id: string): Promise<void> {
  await retryPhoto(getDb(), id);
  kickUploads(groupId);
}

/** Hands the file of a photo on this device to the browser as `<title>.pdf`. */
export async function downloadPdfFile(id: string, title: string): Promise<void> {
  const row = await getDb().blobs.get(id);
  if (row !== undefined) downloadBlob(row.blob, `${fileNamePart(title)}.pdf`);
}

/** A kept picture on this device: its file when it is here, and its facts when it is ours. */
export interface StoredPictureRow {
  blob: Blob | null;
  meta: PhotoMeta | null;
}

/** The files and facts of some photos on this device, live, in the order of `ids`. */
export function useStoredPictureRows(ids: readonly string[]): StoredPictureRow[] | undefined {
  const db = getDb();
  return useLiveQuery(
    async () => {
      if (ids.length === 0) return [];
      const [blobs, metas] = await Promise.all([
        db.blobs.bulkGet([...ids]),
        db.attachments.bulkGet([...ids]),
      ]);
      return ids.map((_, i) => ({
        blob: blobs[i]?.blob ?? null,
        meta: asPhotoRow(metas[i])?.data ?? null,
      }));
    },
    [db, ids.join(',')],
    undefined,
  );
}
