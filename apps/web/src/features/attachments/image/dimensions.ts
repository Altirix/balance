/** Width and height in pixels. */
export interface Size {
  width: number;
  height: number;
}

/**
 * Size after scaling so the longest side is at most `maxSide`. It never scales up. The scale keeps
 * the ratio; each side is rounded and is at least 1 pixel.
 */
export function fitWithin(size: Size, maxSide: number): Size {
  const longest = Math.max(size.width, size.height);
  if (longest <= maxSide) return { width: size.width, height: size.height };
  const scale = maxSide / longest;
  const scaled = (side: number): number =>
    side === longest ? maxSide : Math.max(1, Math.round(side * scale));
  return { width: scaled(size.width), height: scaled(size.height) };
}

/** True when the size is a pair of whole positive numbers inside the given limits. */
export function sizeIsSane(
  size: Size,
  limits: { maxSide: number; maxPixels: number },
): boolean {
  const { width, height } = size;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false;
  if (width < 1 || height < 1) return false;
  if (width > limits.maxSide || height > limits.maxSide) return false;
  return width * height <= limits.maxPixels;
}
