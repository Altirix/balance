import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/schema';
import { fetchPhoto, type FetchOutcome, type RemotePhoto } from '../../features/attachments/fetch';
import { touchViewed } from '../../features/attachments/local';
import { VIEWED_TOUCH_MS } from '../../features/attachments/constants';

/** What the screen shows for one photo. */
export type PhotoFile =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'missing' }
  | { status: 'error' };

/**
 * The picture of one photo as a `blob:` URL. The file comes from the local `blobs` store; when it
 * is not there (a photo of another device, or one the cache dropped) and `canFetch` is true, it
 * is fetched with headers and stored first. The URL is revoked when the component unmounts or the
 * file changes. `retry` tries a failed load again.
 */
export function usePhotoFile(
  photo: RemotePhoto,
  canFetch: boolean,
): { file: PhotoFile; retry: () => void } {
  const db = getDb();
  const { id } = photo;
  const row = useLiveQuery(async () => (await db.blobs.get(id)) ?? null, [id, db], undefined);
  const blob = row?.blob ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<FetchOutcome | 'idle'>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (blob === null) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);

  useEffect(() => {
    if (row === undefined || row !== null || !canFetch) return;
    let live = true;
    setOutcome('idle');
    void fetchPhoto(photo).then((result) => {
      if (live) setOutcome(result);
    });
    return () => {
      live = false;
    };
    // `photo` is a new object on each render; its ID and group say which photo it is.
  }, [row === null, canFetch, id, photo.groupId, attempt]);

  useEffect(() => {
    if (blob !== null) void touchViewed(db, id, Date.now(), VIEWED_TOUCH_MS).catch(() => undefined);
  }, [blob, db, id]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  let file: PhotoFile = { status: 'loading' };
  if (url !== null) file = { status: 'ready', url };
  else if (row === null && outcome === 'missing') file = { status: 'missing' };
  else if (row === null && (outcome === 'error' || !canFetch)) file = { status: 'error' };
  return { file, retry };
}
