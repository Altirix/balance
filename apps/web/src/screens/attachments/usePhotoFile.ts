import { useCallback, useEffect, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { PDF_MIME } from '@balance/schema';
import { useObjectUrl } from '../../components/useObjectUrl';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import {
  PHOTO_STORE,
  fetchPhoto,
  payloadOf,
  touchViewed,
  type FetchOutcome,
  type PhotoRow,
  type RemotePhoto,
} from '../../features/attachments/photos';

/** One photo to show: its facts, and the upload state when it is on this device. */
export interface Item {
  photo: RemotePhoto;
  /** Local state, or null for a photo that only the log knows. */
  local: PhotoRow['state'] | null;
  failure: PhotoRow['data']['failure'];
  notice: PhotoRow['data']['notice'];
  /** Projection version, null while the event is not queued. */
  version: number | null;
}

/** The file is a PDF (a bill), not a photo. */
export function isPdf(item: Item): boolean {
  return item.photo.data.mime === PDF_MIME;
}

/** The server holds the file, so this device may fetch it. */
export function canFetch(item: Item): boolean {
  return item.local === null || item.local === 'remote' || item.local === 'uploaded';
}

/**
 * The photos of one owner: those the log knows, with their local state, then local photos the
 * log does not know yet, oldest first.
 */
export function photoItems(
  rows: readonly PhotoRow[],
  attachments: ProjectionState['attachments'],
  ownerId: string,
  groupId: string,
): Item[] {
  const local = new Map(rows.map((r) => [r.id, r]));
  const logged: Item[] = Object.values(attachments)
    .filter((record) => !record.removed && record.data.owner_id === ownerId)
    .map((record) => ({
      photo: { id: record.id, groupId, ownerId, data: record.data },
      local: local.get(record.id)?.state ?? null,
      failure: null,
      notice: null,
      version: record.version,
    }));
  // A sent photo stays listed from its row until the log has it, so it never blinks out.
  const known = new Set(Object.keys(attachments));
  const pending: Item[] = rows
    .filter((r) => !known.has(r.id) && r.state !== 'remote')
    .sort((x, y) => x.data.created_at - y.data.created_at)
    .map((r) => ({
      photo: { id: r.id, groupId, ownerId, data: payloadOf(r) },
      local: r.state,
      failure: r.data.failure,
      notice: r.data.notice,
      version: null,
    }));
  // Photos made on this device keep the order they were added in, also while their uploads
  // finish one by one; photos of other devices come first, in the order of the log.
  const added = (item: Item) => local.get(item.photo.id)?.data.created_at ?? 0;
  return [...logged, ...pending].sort((x, y) => added(x) - added(y));
}

/** What the screen shows for one photo. */
export type PhotoFile =
  | { status: 'loading' }
  | { status: 'ready'; url: string; blob: Blob }
  | { status: 'missing' }
  | { status: 'error' };

/**
 * The picture of one photo as a `blob:` URL, revoked when it is no longer shown. The file comes
 * from this device; when it is not here (another device's photo, or one the cache dropped) and
 * `canLoad` is true, it is fetched with headers and stored first. `retry` tries a failed load again.
 */
export function usePhotoFile(
  photo: RemotePhoto,
  canLoad: boolean,
): { file: PhotoFile; retry: () => void } {
  const db = getDb();
  const { id, groupId } = photo;
  const row = useLiveQuery(async () => (await db.blobs.get(id)) ?? null, [id, db], undefined);
  const blob = row?.blob ?? null;
  const url = useObjectUrl(blob);
  const [outcome, setOutcome] = useState<FetchOutcome | 'idle'>('idle');
  const [attempt, setAttempt] = useState(0);
  const absent = row === null;

  useEffect(() => {
    if (!absent || !canLoad) return;
    let live = true;
    setOutcome('idle');
    void fetchPhoto(photo).then((result) => {
      if (live) setOutcome(result);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `photo` is new on each render; its ID and group name it
  }, [absent, canLoad, id, groupId, attempt]);

  useEffect(() => {
    if (blob === null) return;
    void touchViewed(db, id, Date.now(), PHOTO_STORE.viewedTouchMs).catch(() => undefined);
  }, [blob, db, id]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (url !== null && blob !== null) return { file: { status: 'ready', url, blob }, retry };
  if (absent && outcome === 'missing') return { file: { status: 'missing' }, retry };
  if (absent && (outcome === 'error' || !canLoad)) return { file: { status: 'error' }, retry };
  return { file: { status: 'loading' }, retry };
}
