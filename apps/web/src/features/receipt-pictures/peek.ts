import { unionBox, type NormBox } from '@balance/receipt-reader';

/*
 * The geometry of the peek (02 Architecture 13.5): which part of the processed receipt picture a
 * magnified crop shows for one line, and where the line's boxes fall in that crop. Pure, so it is
 * tested without a canvas.
 */

/** A picture the peek and the viewer can draw: in memory (review) or the stored attachment. */
export interface PeekPicture {
  image: Blob;
  width: number;
  height: number;
}

/** A rectangle in pixels of the picture. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Context kept above and below the line, as a share of the line's height (at least). */
const PEEK_CONTEXT = 0.9;
/**
 * Context for one place of an item read in several (its item sheet's swipe): about a line above
 * and below, so each place shows its neighbours and a swipe visibly moves to another place.
 */
export const PLACES_CONTEXT = 2.4;
/** Least context above and below, as a share of the picture width (a short line on a tall strip). */
const PEEK_MIN_CONTEXT = 0.035;
/** Room left and right of the line, as a share of the picture width. */
const PEEK_SIDE = 0.03;

/**
 * The part of the picture a peek shows: the line's boxes (item, then coupon) with a little room
 * at the sides and some context above and below, inside the picture.
 */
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

/** A normalised box of the picture as a rectangle in a drawing of `crop` that is `scale` times larger. */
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

/** Where the peek opens: above the row when there is room for it there, else below. */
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

/** Box as data text for tests and tools: four numbers with four decimals. */
export function boxText(box: NormBox): string {
  return [box.x0, box.y0, box.x1, box.y1].map((n) => n.toFixed(4)).join(',');
}
