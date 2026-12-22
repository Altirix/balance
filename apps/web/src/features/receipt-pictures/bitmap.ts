import { useEffect, useRef } from 'react';

// One decode per picture while someone holds it. The last release closes the bitmap at once, so
// its pixel memory does not wait for a garbage collection.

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

/** Returns the release; releasing twice does nothing more. */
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
    held.job.then(
      (bitmap) => bitmap?.close(),
      () => undefined,
    );
  };
}

/** Call it while holding the picture; one nobody holds is decoded once and the caller closes it. */
export function pictureBitmap(image: Blob): Promise<ImageBitmap | null> {
  return decoded.get(image)?.job ?? decode(image);
}

/** @internal For tests. */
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

/** Holds each picture of the list while the component shows it. */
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

export function tokenOf(el: Element, name: string, fallback: string): string {
  try {
    const value = getComputedStyle(el).getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  } catch {
    return fallback;
  }
}
