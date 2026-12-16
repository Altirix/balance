/*
 * Decoded receipt pictures for the peek and the viewer. One decode for each picture while it is
 * in memory: the cache is keyed by the Blob, so it goes when the picture goes.
 */

const decoded = new WeakMap<Blob, Promise<ImageBitmap | null>>();

/** The picture decoded, or null when this browser cannot decode it (no `createImageBitmap`). */
export function pictureBitmap(image: Blob): Promise<ImageBitmap | null> {
  const known = decoded.get(image);
  if (known !== undefined) return known;
  const job =
    typeof createImageBitmap === 'function'
      ? createImageBitmap(image).catch(() => null)
      : Promise.resolve(null);
  decoded.set(image, job);
  return job;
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
