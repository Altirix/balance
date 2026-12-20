import { useEffect, useRef, useState } from 'react';
import { prepareImage } from '../../features/attachments/image';
import { SCAN_THUMB_SIDE } from '../../features/scan/constants';
import type { ScanPhoto } from '../../features/scan/stitch/photos';

/** Each made once, freed when its photo leaves the list. Null: it cannot be shown small. */
export function usePhotoThumbs(
  photos: readonly ScanPhoto[],
): Readonly<Record<string, string | null>> {
  const urls = useRef(new Map<string, string | null>());
  const started = useRef(new Set<string>());
  // One small picture at a time, so a phone does not decode a dozen photos at once.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [, setVersion] = useState(0);

  useEffect(() => {
    const live = new Set(photos.map((p) => p.id));
    for (const [id, url] of urls.current) {
      if (live.has(id)) continue;
      if (url !== null) URL.revokeObjectURL(url);
      urls.current.delete(id);
      started.current.delete(id);
    }
    for (const photo of photos) {
      if (started.current.has(photo.id)) continue;
      started.current.add(photo.id);
      queue.current = queue.current.then(async () => {
        if (!started.current.has(photo.id)) return;
        let url: string | null;
        try {
          url = URL.createObjectURL(
            (await prepareImage(photo.file, { maxSide: SCAN_THUMB_SIDE })).blob,
          );
        } catch {
          url = null;
        }
        if (!started.current.has(photo.id)) {
          if (url !== null) URL.revokeObjectURL(url);
          return;
        }
        urls.current.set(photo.id, url);
        setVersion((n) => n + 1);
      });
    }
  }, [photos]);

  useEffect(() => {
    const held = urls.current;
    const begun = started.current;
    return () => {
      for (const url of held.values()) if (url !== null) URL.revokeObjectURL(url);
      held.clear();
      begun.clear();
    };
  }, []);

  return Object.fromEntries(urls.current);
}
