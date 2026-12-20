import { unionBox, type NormBox } from '@balance/receipt-reader';

// The geometry of the peek (02 Architecture 13.5). Pure, so it is tested without a canvas.

/** In memory (review) or the stored attachment. */
export interface PeekPicture {
  image: Blob;
  width: number;
  height: number;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Context above and below, as a share of the line's height. */
const PEEK_CONTEXT = 0.9;
/** For one place of an item read in several: a swipe visibly moves to another place. */
export const PLACES_CONTEXT = 2.4;
/** Shares of the picture width: least context (a short line on a tall strip), side room. */
const PEEK_MIN_CONTEXT = 0.035;
const PEEK_SIDE = 0.03;

export function peekRect(
  box: NormBox,
  coupon: NormBox | undefined,
  width: number,
  height: number,
  share = PEEK_CONTEXT,
): PixelRect {
  const all = coupon === undefined ? box : unionBox(box, coupon);
  const lineHeight = (all.y1 - all.y0) * height;
  const context = Math.max(lineHeight * share, PEEK_MIN_CONTEXT * width);
  const side = PEEK_SIDE * width;
  const x0 = Math.max(0, all.x0 * width - side);
  const x1 = Math.min(width, all.x1 * width + side);
  const y0 = Math.max(0, all.y0 * height - context);
  const y1 = Math.min(height, all.y1 * height + context);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

export function boxInCrop(
  box: NormBox,
  crop: PixelRect,
  width: number,
  height: number,
  scale: number,
): PixelRect {
  return {
    x: (box.x0 * width - crop.x) * scale,
    y: (box.y0 * height - crop.y) * scale,
    w: (box.x1 - box.x0) * width * scale,
    h: (box.y1 - box.y0) * height * scale,
  };
}

/** Above the row when there is room, else below. */
export function peekSide(
  rowTop: number,
  rowBottom: number,
  viewportHeight: number,
  needed: number,
): 'above' | 'below' {
  const above = rowTop;
  const below = viewportHeight - rowBottom;
  if (above >= needed) return 'above';
  if (below >= needed) return 'below';
  return above >= below ? 'above' : 'below';
}

/** For tests and tools. */
export function boxText(box: NormBox): string {
  return [box.x0, box.y0, box.x1, box.y1].map((n) => n.toFixed(4)).join(',');
}
