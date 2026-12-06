import {
  fromStoredBox,
  rebaseBox,
  receiptCrop,
  toStoredBox,
  type ItemPosition,
  type NormBox,
  type PagePoint,
  type StripCut,
  type StripPlacement,
} from '@balance/core';
import {
  MAX_RECEIPT_PICTURE_TOP,
  MAX_RECEIPT_PICTURES,
  RECEIPT_BOX_SCALE,
  type ReceiptLinePosition,
} from '@balance/schema';
import { MAX_PHOTOS_PER_OWNER } from '../attachments/constants';

/*
 * Which parts of the processed receipt strips a saved expense keeps (02 Architecture 9.6, 04
 * Algorithms 3.12), and the positions of its lines on the kept pictures. Pure: the canvas work is
 * in `keep-pictures-canvas.ts`.
 *
 * By default only the part from the top of the first item to the bottom of the totals block is
 * kept, so the payment slip under the totals (card digits, merchant and membership numbers) and
 * the shop header are left out. "Keep the whole receipt" keeps every strip whole. Strips are kept
 * one picture each, never stitched into one tall picture.
 */

/** What the plan needs about the strips of the device reading. */
export interface KeepInput {
  /** The strips in receipt order with their top in the joined view, in strip widths. */
  placements: readonly StripPlacement[];
  /** Height over width of each strip's processed picture, by photo. */
  aspects: ReadonlyMap<number, number>;
  /** The positions of the item lines of the review (photo index and box). */
  positions: readonly (ItemPosition | null)[];
  /** The bottom of the totals block, or null when the reader found none. */
  totalsEnd: PagePoint | null;
  /** "Keep the whole receipt". */
  whole: boolean;
}

/** The plan of the kept pictures. */
export interface KeepPlan {
  /** The kept part of each kept strip, in receipt order. One picture each. */
  cuts: readonly StripCut[];
  /** For each kept picture: its top in the joined view, in ten-thousandths of its width. */
  tops: readonly number[];
  /** True when the crop to the items and totals was used (false: the whole receipt). */
  cropped: boolean;
}

/**
 * The kept part of the strips. With `whole`, or with no totals found, every placed strip is kept
 * whole. Strips past `MAX_RECEIPT_PICTURES` are left out, and so are the positions of their lines.
 * This can happen: a stitched receipt may have up to `SCAN_MAX_PHOTOS` photos.
 */
export function planKeptPictures(input: KeepInput): KeepPlan {
  const crop = input.whole
    ? null
    : receiptCrop({
        placements: input.placements,
        aspects: input.aspects,
        positions: input.positions,
        totalsEnd: input.totalsEnd,
      });
  const useCrop = crop !== null && crop.length > 0;
  const cuts = (
    useCrop
      ? crop
      : input.placements
          .filter((p) => (input.aspects.get(p.page) ?? 0) > 0)
          .map((p) => ({ page: p.page, y0: 0, y1: 1 }))
  ).slice(0, MAX_RECEIPT_PICTURES);
  const topOf = new Map(input.placements.map((p) => [p.page, p.top]));
  const joinedTops = cuts.map(
    (c) => (topOf.get(c.page) ?? 0) + c.y0 * (input.aspects.get(c.page) ?? 0),
  );
  const start = joinedTops.length === 0 ? 0 : Math.min(...joinedTops);
  const tops = joinedTops.map((t) =>
    Math.min(MAX_RECEIPT_PICTURE_TOP, Math.max(0, Math.round((t - start) * RECEIPT_BOX_SCALE))),
  );
  return { cuts, tops, cropped: useCrop };
}

/**
 * A line position of the review as stored on the expense: the index of the kept picture and the
 * box rebased to the kept part, in ten-thousandths. Null when its strip is not kept or its box is
 * outside the kept part. A coupon box outside the kept part is left out.
 */
export function storedPosition(
  position: ItemPosition | null | undefined,
  plan: KeepPlan,
): ReceiptLinePosition | null {
  if (position === null || position === undefined) return null;
  const picture = plan.cuts.findIndex((c) => c.page === position.page);
  const cut = plan.cuts[picture];
  if (cut === undefined) return null;
  const rebased = rebaseBox(position.box, cut);
  const box = rebased === null ? null : toStoredBox(rebased);
  if (box === null) return null;
  const couponRebased = position.coupon === undefined ? null : rebaseBox(position.coupon, cut);
  const coupon = couponRebased === null ? null : toStoredBox(couponRebased);
  return { picture, box, ...(coupon === null ? {} : { coupon }) };
}

/** A stored position as normalised boxes on its picture. */
export function positionBoxes(position: ReceiptLinePosition): { box: NormBox; coupon?: NormBox } {
  return {
    box: fromStoredBox(position.box),
    ...(position.coupon === undefined ? {} : { coupon: fromStoredBox(position.coupon) }),
  };
}

/** How many photos a save keeps, and whether that fits the limit of one expense. */
export function keptCount(strips: number, originals: number): { count: number; fits: boolean } {
  const count = strips + originals;
  return { count, fits: count <= MAX_PHOTOS_PER_OWNER };
}
