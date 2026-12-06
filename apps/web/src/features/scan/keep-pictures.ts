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
import { MAX_IMAGE_SIDE } from '../attachments/image/constants';

/*
 * Which parts of the processed receipt strips a saved expense keeps (02 Architecture 9.6, 04
 * Algorithms 3.12), and the positions of its lines on the kept pictures. Pure: the canvas work is
 * in `keep-pictures-canvas.ts`.
 *
 * By default only the part from the top of the first item to the bottom of the totals block is
 * kept, so the payment slip under the totals (card digits, merchant and membership numbers) and
 * the shop header are left out. "Keep the whole receipt" keeps every strip whole. Each strip is
 * its own picture.
 *
 * An expense names at most `MAX_RECEIPT_PICTURES` pictures, and a stitched receipt can have up to
 * `SCAN_MAX_PHOTOS` strips. Only then are neighbouring short strips joined into one picture, in
 * their places of the joined view, as long as each joined picture stays readable once the
 * attachment pipeline has scaled it to `MAX_IMAGE_SIDE`: it must keep `KEEP_MIN_WIDTH_PX` of width
 * (or the width its strips have, when they are narrower). What still does not fit is left out, the
 * plan says how much, and the lines on it get no position.
 */

/** Narrowest width, in pixels, that a joined picture may have after the 1600 pixel rule. */
export const KEEP_MIN_WIDTH_PX = 600;

/** What the plan needs about the strips of the device reading. */
export interface KeepInput {
  /** The strips in receipt order with their top in the joined view, in strip widths. */
  placements: readonly StripPlacement[];
  /** Height over width of each strip's processed picture, by photo. */
  aspects: ReadonlyMap<number, number>;
  /** Width in pixels of each strip's processed picture, by photo. Unknown: wide enough. */
  widths?: ReadonlyMap<number, number>;
  /** The positions of the item lines of the review (photo index and box). */
  positions: readonly (ItemPosition | null)[];
  /** The bottom of the totals block, or null when the reader found none. */
  totalsEnd: PagePoint | null;
  /** "Keep the whole receipt". */
  whole: boolean;
}

/** The kept part of one strip, and where it sits on its kept picture. */
export interface KeptPart extends StripCut {
  /** Top of the part on its picture, in strip widths (a picture is one strip wide). */
  readonly offset: number;
  /** Height of the part, in strip widths. */
  readonly height: number;
}

/** One kept picture: one strip part, or neighbouring short parts joined in their places. */
export interface KeptPicture {
  readonly parts: readonly KeptPart[];
  /** Height over width of the picture. */
  readonly aspect: number;
}

/** The plan of the kept pictures. */
export interface KeepPlan {
  /** The kept pictures, in receipt order. */
  pictures: readonly KeptPicture[];
  /** The strip parts on the kept pictures, in receipt order. */
  cuts: readonly KeptPart[];
  /** For each kept picture: its top in the joined view, in ten-thousandths of its width. */
  tops: readonly number[];
  /** True when the crop to the items and totals was used (false: the whole receipt). */
  cropped: boolean;
  /** Strips that hold some of the part to keep, kept or not. */
  strips: number;
  /** Pictures that the whole part needs. More than `pictures` means some of it is left out. */
  needed: number;
}

/** True when the kept part has strips that are not on a kept picture. */
export function planDrops(plan: KeepPlan): boolean {
  return plan.cuts.length < plan.strips;
}

/** The part of a cut in the joined view, in strip widths. */
interface Span {
  cut: StripCut;
  top: number;
  bottom: number;
}

/** Tallest a joined picture may be, in widths, with strips this many pixels wide. */
function joinedAspectMax(minWidth: number): number {
  return MAX_IMAGE_SIDE / Math.max(1, Math.min(KEEP_MIN_WIDTH_PX, minWidth));
}

/** The picture of a run of neighbouring spans. */
function pictureOf(run: readonly Span[], aspects: ReadonlyMap<number, number>): KeptPicture {
  const top = Math.min(...run.map((s) => s.top));
  const bottom = Math.max(...run.map((s) => s.bottom));
  const parts = run.map((s) => ({
    ...s.cut,
    offset: s.top - top,
    height: (s.cut.y1 - s.cut.y0) * (aspects.get(s.cut.page) ?? 0),
  }));
  return { parts, aspect: bottom - top };
}

/**
 * Packs the spans into as few pictures as the readability rule allows, in receipt order. A strip
 * part taller than the rule is a picture on its own, as it always was.
 */
function joinSpans(
  spans: readonly Span[],
  widths: ReadonlyMap<number, number> | undefined,
): Span[][] {
  const runs: Span[][] = [];
  let run: Span[] = [];
  const width = (s: Span) => widths?.get(s.cut.page) ?? Number.POSITIVE_INFINITY;
  for (const span of spans) {
    const next = [...run, span];
    const top = Math.min(...next.map((s) => s.top));
    const bottom = Math.max(...next.map((s) => s.bottom));
    const narrowest = Math.min(...next.map(width));
    if (run.length > 0 && bottom - top > joinedAspectMax(narrowest)) {
      runs.push(run);
      run = [span];
    } else run = next;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/**
 * The kept pictures. With `whole`, or with no totals found, every placed strip is kept whole.
 * Past `MAX_RECEIPT_PICTURES` strips, neighbouring short strips are joined (see above); pictures
 * past the limit are left out, and so are the positions of their lines. `strips` and `needed`
 * say how much of the receipt that is, for the review to say before the save.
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
  const all: StripCut[] = useCrop
    ? crop
    : input.placements
        .filter((p) => (input.aspects.get(p.page) ?? 0) > 0)
        .map((p) => ({ page: p.page, y0: 0, y1: 1 }));
  const topOf = new Map(input.placements.map((p) => [p.page, p.top]));
  const spans: Span[] = all.map((cut) => {
    const aspect = input.aspects.get(cut.page) ?? 0;
    const top = (topOf.get(cut.page) ?? 0) + cut.y0 * aspect;
    return { cut, top, bottom: top + (cut.y1 - cut.y0) * aspect };
  });
  const runs =
    spans.length > MAX_RECEIPT_PICTURES ? joinSpans(spans, input.widths) : spans.map((s) => [s]);
  const kept = runs.slice(0, MAX_RECEIPT_PICTURES).map((run) => pictureOf(run, input.aspects));
  const joinedTops = runs
    .slice(0, MAX_RECEIPT_PICTURES)
    .map((run) => Math.min(...run.map((s) => s.top)));
  const start = joinedTops.length === 0 ? 0 : Math.min(...joinedTops);
  const tops = joinedTops.map((t) =>
    Math.min(MAX_RECEIPT_PICTURE_TOP, Math.max(0, Math.round((t - start) * RECEIPT_BOX_SCALE))),
  );
  return {
    pictures: kept,
    cuts: kept.flatMap((p) => p.parts),
    tops,
    cropped: useCrop,
    strips: all.length,
    needed: runs.length,
  };
}

/** A box on a strip part as a box on its kept picture. */
function onPicture(box: NormBox, part: KeptPart, picture: KeptPicture): NormBox | null {
  const rebased = rebaseBox(box, part);
  if (rebased === null || !(picture.aspect > 0)) return null;
  const y = (v: number) => (part.offset + v * part.height) / picture.aspect;
  return { x0: rebased.x0, y0: y(rebased.y0), x1: rebased.x1, y1: y(rebased.y1) };
}

/**
 * A line position of the review as stored on the expense: the index of the kept picture and the
 * box moved onto it, in ten-thousandths. Null when its strip is not kept or its box is outside
 * the kept part. A coupon box outside the kept part is left out.
 */
export function storedPosition(
  position: ItemPosition | null | undefined,
  plan: KeepPlan,
): ReceiptLinePosition | null {
  if (position === null || position === undefined) return null;
  const index = plan.pictures.findIndex((p) => p.parts.some((c) => c.page === position.page));
  const picture = plan.pictures[index];
  const part = picture?.parts.find((c) => c.page === position.page);
  if (picture === undefined || part === undefined) return null;
  const placed = onPicture(position.box, part, picture);
  const box = placed === null ? null : toStoredBox(placed);
  if (box === null) return null;
  const couponPlaced =
    position.coupon === undefined ? null : onPicture(position.coupon, part, picture);
  const coupon = couponPlaced === null ? null : toStoredBox(couponPlaced);
  return { picture: index, box, ...(coupon === null ? {} : { coupon }) };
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
