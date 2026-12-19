import { useEffect, useMemo, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import type { ReceiptPicture } from '@balance/schema';
import { fetchPhoto, type FetchOutcome } from '../../features/attachments/photos';
import { useStoredPictureRows } from '../../features/attachments/stored';
import { useHeldPictures } from '../../features/receipt-pictures/bitmap';
import type { PeekPicture } from '../../features/receipt-pictures/peek';

/** A kept receipt picture as the peek sees it: ready, coming in, or not available. */
export type StoredPicture = PeekPicture | 'loading' | null;

/**
 * The kept receipt pictures of an itemised expense (02 Architecture 9.6), in the order the
 * expense names them, for the peek and the joined viewer of every member. A picture comes from
 * the local file store, or is fetched once with the group's headers when this device does not
 * have it yet. A picture whose attachment was removed, or that the server no longer has, is null:
 * its lines show no peek.
 */
export function useStoredPictures(
  groupId: string,
  state: ProjectionState,
  inputs: { receipt_pictures?: readonly ReceiptPicture[] | undefined } | null,
): { pictures: StoredPicture[]; tops: number[] } {
  const list = inputs?.receipt_pictures ?? [];
  const ids: string[] = list.map((p) => p.attachment_id);
  const idsKey = ids.join(',');
  const rows = useStoredPictureRows(ids);
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, FetchOutcome>>>({});

  // Fetch each picture this device does not hold yet, once.
  useEffect(() => {
    if (rows === undefined) return;
    let live = true;
    ids.forEach((id, i) => {
      const record = state.attachments[id];
      if (rows[i]?.blob != null || record === undefined || record.removed || id in outcomes) return;
      const show = (outcome: FetchOutcome) => {
        if (live) setOutcomes((o) => ({ ...o, [id]: outcome }));
      };
      const photo = { id, groupId, ownerId: record.data.owner_id, data: record.data };
      // A fetch that throws (the local store would not take the file) is a failed one.
      fetchPhoto(photo).then(show, () => show('error'));
    });
    return () => {
      live = false;
    };
    // The IDs, the rows, and the records say what to fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the IDs, rows and records say what to fetch; `outcomes` only skips done fetches
  }, [rows, idsKey, groupId, state.attachments]);

  const pictures = useMemo((): StoredPicture[] => {
    return ids.map((id, i) => {
      const record = state.attachments[id];
      if (record?.removed === true) return null;
      const row = rows?.[i];
      if (row === undefined) return 'loading';
      const width = record?.data.width ?? row.meta?.width ?? 0;
      const height = record?.data.height ?? row.meta?.height ?? 0;
      if (row.blob !== null && width > 0 && height > 0) {
        return { image: row.blob, width, height };
      }
      if (record === undefined) return row.meta === null ? null : 'loading';
      const outcome = outcomes[id];
      return outcome === 'missing' || outcome === 'error' ? null : 'loading';
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `idsKey` stands for `ids`, which is new on each render
  }, [idsKey, rows, state.attachments, outcomes]);

  // The decodes of the kept pictures stay while the expense is on screen, for every peek.
  useHeldPictures(pictures.map((p) => (p === null || p === 'loading' ? null : p.image)));

  return { pictures, tops: list.map((p) => p.top) };
}
