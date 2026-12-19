import { useEffect, useRef } from 'react';

/*
 * Decoded receipt pictures for the peek and the viewer. One decode for each picture while someone
 * holds it: the scan flow holds the pictures of its photos, the saved expense holds its kept
 * pictures, and the peek and the viewer hold what they draw. When the last holder lets go, the
 * bitmap is closed at once, so its pixel memory does not wait for a garbage collection.
 */

interface Entry {
  job: Promise<ImageBitmap | null>;
  holders: number;
}

const decoded = new Map<Blob, Entry>();

function decode(image: Blob): Promise<ImageBitmap | null> {
  return typeof createImageBitmap === 'function'
    ? createImageBitmap(image).catch(() => null)
    : Promise.resolve(null);
}

/**
 * Holds a picture: its decode stays while it is held. Returns the release. A release after the
 * last one closes the bitmap; releasing twice does nothing more.
 */
export function holdPicture(image: Blob): () => void {
  const entry = decoded.get(image);
  if (entry === undefined) decoded.set(image, { job: decode(image), holders: 1 });
  else entry.holders += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const held = decoded.get(image);
    if (held === undefined) return;
    held.holders -= 1;
    if (held.holders > 0) return;
    decoded.delete(image);
    // The job never rejects: a picture that does not decode is null.
    held.job.then(
      (bitmap) => bitmap?.close(),
      () => undefined,
    );
  };
}

/**
 * The picture decoded, or null when this browser cannot decode it (no `createImageBitmap`). Call
 * it while holding the picture (`holdPicture`): the bitmap is closed when the last holder lets go.
 * A picture nobody holds is decoded for this call only, and the caller must close it.
 */
export function pictureBitmap(image: Blob): Promise<ImageBitmap | null> {
  return decoded.get(image)?.job ?? decode(image);
}

/** How many pictures are decoded and held now. For tests. */
export function heldPictureCount(): number {
  return decoded.size;
}

const ids = new WeakMap<Blob, number>();
let nextId = 1;
function idOf(image: Blob): number {
  let id = ids.get(image);
  if (id === undefined) {
    id = nextId;
    nextId += 1;
    ids.set(image, id);
  }
  return id;
}

/**
 * Holds each picture of the list while the component shows it. A picture that leaves the list is
 * let go at once; one that stays keeps its decode. All are let go when the component unmounts.
 */
export function useHeldPictures(images: readonly (Blob | null | undefined)[]): void {
  const held = useRef(new Map<Blob, () => void>());
  const live = images.filter((b): b is Blob => b !== null && b !== undefined);
  const key = live.map(idOf).join(',');
  const current = useRef(live);
  current.current = live;
  useEffect(() => {
    const next = new Set(current.current);
    for (const [image, release] of held.current) {
      if (next.has(image)) continue;
      release();
      held.current.delete(image);
    }
    for (const image of next) {
      if (!held.current.has(image)) held.current.set(image, holdPicture(image));
    }
  }, [key]);
  useEffect(() => {
    const map = held.current;
    return () => {
      for (const release of map.values()) release();
      map.clear();
    };
  }, []);
}

/** A CSS custom property of an element (a colour token), or the fallback. */
export function tokenOf(el: Element, name: string, fallback: string): string {
  try {
    const value = getComputedStyle(el).getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  } catch {
    return fallback;
  }
}
