import { RECEIPT_BOX_SCALE, type ReceiptBox } from '@balance/schema';
import type { OcrBox } from './types';

/*
 * Where a receipt line was read (02 Architecture 13.5, 04 Algorithms 3.12). Every scanned line can
 * carry the photo (strip) it was read from and a box on that strip's processed picture, so the
 * app can show the member the place on the receipt. A box is normalised to its picture (0 to 1),
 * so it survives any resize of the picture. Positions are display data only: no money rule reads
 * them.
 *
 * Pure.
 */

/** A box normalised to its picture: 0 is the left or top edge, 1 the right or bottom. */
export interface NormBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Where one reader line was read: the photo (page) index and the box on its processed picture. */
export interface LinePlace {
  readonly page: number;
  readonly box: NormBox;
}

/**
 * Where one draft item was read: the photo, the box of the whole printed item (both rows of a
 * two-row item), and the box of the coupon printed under it, when it has one on the same photo.
 */
export interface ItemPosition {
  readonly page: number;
  readonly box: NormBox;
  readonly coupon?: NormBox;
}

/** Where a strip sits in the joined view: its top, in widths of the strip (all strips one width). */
export interface StripPlacement {
  readonly page: number;
  /** Top of the strip in the joined view, in strip widths. */
  readonly top: number;
}

/** A height on one photo: the photo and a normalised y (0 top, 1 bottom). */
export interface PagePoint {
  readonly page: number;
  readonly y: number;
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

/** The box in pixels of a `width` by `height` picture as a normalised box. Null with no size. */
export function normaliseBox(box: OcrBox, width: number, height: number): NormBox | null {
  if (!(width > 0) || !(height > 0)) return null;
  const out = {
    x0: clamp01(box.x0 / width),
    y0: clamp01(box.y0 / height),
    x1: clamp01(box.x1 / width),
    y1: clamp01(box.y1 / height),
  };
  return out.x1 > out.x0 && out.y1 > out.y0 ? out : null;
}

/** The smallest box that holds both. */
export function unionBox(a: NormBox, b: NormBox): NormBox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/** How far a box sits from the top or bottom edge of its picture (0 at the edge). */
export function edgeDistance(box: NormBox): number {
  return Math.min(box.y0, 1 - box.y1);
}

/**
 * The better placed of two readings of one line: the one farther from the top or bottom edge of
 * its photo, where print is sharpest and least cut. A tie keeps `a`. Null only when both are null.
 */
export function betterPlace(a: LinePlace | null, b: LinePlace | null): LinePlace | null {
  if (a === null) return b;
  if (b === null) return a;
  return edgeDistance(b.box) > edgeDistance(a.box) ? b : a;
}

/** One OCR line as the position helpers see it. */
export interface PlacedOcrLine {
  readonly page: number;
  readonly box: OcrBox | null;
  readonly width: number;
  readonly height: number;
}

/**
 * The position of a draft item from the OCR lines it came from (the plain parser's `item_lines`).
 * The lines of the first photo among them make the box; lines of other photos are left out.
 * Null when no line has a box.
 */
export function positionFromOcrLines(
  indexes: readonly number[],
  lineAt: (index: number) => PlacedOcrLine | null,
): ItemPosition | null {
  let page: number | null = null;
  let box: NormBox | null = null;
  for (const i of indexes) {
    const line = lineAt(i);
    if (line === null || line.box === null) continue;
    const norm = normaliseBox(line.box, line.width, line.height);
    if (norm === null) continue;
    if (page === null) page = line.page;
    if (line.page !== page) continue;
    box = box === null ? norm : unionBox(box, norm);
  }
  return page === null || box === null ? null : { page, box };
}

/** A normalised box in the stored form of the schema: whole ten-thousandths, with a size. */
export function toStoredBox(box: NormBox): ReceiptBox | null {
  const at = (n: number) => Math.round(clamp01(n) * RECEIPT_BOX_SCALE);
  const out = { x0: at(box.x0), y0: at(box.y0), x1: at(box.x1), y1: at(box.y1) };
  return out.x1 > out.x0 && out.y1 > out.y0 ? out : null;
}

/** A stored box as a normalised box. */
export function fromStoredBox(box: ReceiptBox): NormBox {
  return {
    x0: box.x0 / RECEIPT_BOX_SCALE,
    y0: box.y0 / RECEIPT_BOX_SCALE,
    x1: box.x1 / RECEIPT_BOX_SCALE,
    y1: box.y1 / RECEIPT_BOX_SCALE,
  };
}

/** A strip and its height in widths (height over width of its processed picture). */
export interface StripShape {
  readonly page: number;
  readonly aspect: number;
}

/**
 * Placements of strips that have no overlap to place them by: one under the other, in the order
 * given, with no gap.
 */
export function stackStrips(strips: readonly StripShape[]): StripPlacement[] {
  let top = 0;
  return strips.map((s) => {
    const out = { page: s.page, top };
    top += s.aspect > 0 ? s.aspect : 0;
    return out;
  });
}

/** Room kept above the first item and below the totals by the crop, in strip widths. */
export const RECEIPT_CROP_MARGIN = 0.012;
/** A strip that would keep less than this share of its height is left out of the crop. */
const CROP_MIN_SHARE = 0.01;

/** The part of one strip that a crop keeps: normalised top and bottom. */
export interface StripCut {
  readonly page: number;
  readonly y0: number;
  readonly y1: number;
}

/** Input of `receiptCrop`. */
export interface ReceiptCropInput {
  /** The strips in receipt order with their place in the joined view. */
  readonly placements: readonly StripPlacement[];
  /** Height over width of each strip's picture, by page. */
  readonly aspects: ReadonlyMap<number, number>;
  /** The positions of the item lines (and their coupons). */
  readonly positions: readonly (ItemPosition | null)[];
  /** The bottom of the totals block, or null when the reader found no total. */
  readonly totalsEnd: PagePoint | null;
}

/**
 * The default crop of kept receipt pictures (04 Algorithms 3.12): only the part of the receipt
 * from the top of the first item to the bottom of the totals block, so the payment slip and
 * everything under it (card digits, merchant and membership numbers) and the header above the
 * items are left out. The crop never cuts an item: it reaches at least to the bottom of the lowest
 * item. Null (keep the whole receipt) when the reader found no total or no item position. A strip
 * that holds none of the kept part is left out of the result.
 */
export function receiptCrop(input: ReceiptCropInput): StripCut[] | null {
  const { placements, aspects, totalsEnd } = input;
  if (totalsEnd === null) return null;
  const topOf = new Map(placements.map((p) => [p.page, p.top]));
  const joined = (page: number, y: number): number | null => {
    const top = topOf.get(page);
    const aspect = aspects.get(page);
    return top === undefined || aspect === undefined || !(aspect > 0) ? null : top + y * aspect;
  };
  const end = joined(totalsEnd.page, totalsEnd.y);
  if (end === null) return null;
  const span = itemSpan(input.positions, joined);
  if (span === null) return null;
  const from = span.first - RECEIPT_CROP_MARGIN;
  const to = Math.max(end, span.last) + RECEIPT_CROP_MARGIN;
  const cuts: StripCut[] = [];
  for (const p of placements) {
    const aspect = aspects.get(p.page);
    if (aspect === undefined || !(aspect > 0)) continue;
    const y0 = clamp01((from - p.top) / aspect);
    const y1 = clamp01((to - p.top) / aspect);
    if (y1 - y0 < CROP_MIN_SHARE) continue;
    cuts.push({ page: p.page, y0, y1 });
  }
  return cuts;
}

/** The top of the highest item box and the bottom of the lowest, in the joined view. */
function itemSpan(
  positions: ReceiptCropInput['positions'],
  joined: (page: number, y: number) => number | null,
): { first: number; last: number } | null {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const p of positions) {
    if (p === null) continue;
    const boxes = p.coupon === undefined ? [p.box] : [p.box, p.coupon];
    for (const b of boxes) {
      first = Math.min(first, joined(p.page, b.y0) ?? first);
      last = Math.max(last, joined(p.page, b.y1) ?? last);
    }
  }
  return Number.isFinite(first) ? { first, last } : null;
}

/**
 * A box of a strip, after the strip was cut to `cut`: normalised to the part kept. Null when the
 * box lies outside the part kept.
 */
export function rebaseBox(box: NormBox, cut: { y0: number; y1: number }): NormBox | null {
  const span = cut.y1 - cut.y0;
  if (!(span > 0)) return null;
  const y0 = clamp01((box.y0 - cut.y0) / span);
  const y1 = clamp01((box.y1 - cut.y0) / span);
  return y1 > y0 ? { x0: box.x0, y0, x1: box.x1, y1 } : null;
}
