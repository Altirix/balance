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
} from '@balance/receipt-reader';
import {
  MAX_ATTACHMENTS_PER_OWNER,
  MAX_ATTACHMENT_LONG_SIDE,
  MAX_ATTACHMENT_PIXELS,
  MAX_RECEIPT_PICTURE_TOP,
  MAX_RECEIPT_PICTURES,
  RECEIPT_BOX_SCALE,
  type ReceiptLinePosition,
} from '@balance/schema';

// Which parts of the processed receipt strips a saved expense keeps, and where its lines sit on
// the kept pictures. By default only the items and totals are kept, so the payment slip under the
// totals (card digits, membership numbers) and the shop header are left out. The strips are joined
// into as few pictures as stay readable once fitted to the stored limits (`KEEP_MIN_WIDTH_PX`
// wide); what still does not fit is left out, and the plan says how much.

const KEEP_MIN_WIDTH_PX = 600;

function tallestAt(width: number): number {
  return Math.min(MAX_ATTACHMENT_LONG_SIDE / width, MAX_ATTACHMENT_PIXELS / (width * width));
}

interface KeepInput {
  placements: readonly StripPlacement[];
  aspects: ReadonlyMap<number, number>;
  /** Width in pixels of each strip's processed picture, by photo. Unknown: wide enough. */
  widths?: ReadonlyMap<number, number>;
  positions: readonly (ItemPosition | null)[];
  totalsEnd: PagePoint | null;
  whole: boolean;
}

interface KeptPart extends StripCut {
  readonly offset: number;
  readonly height: number;
}

interface KeptPicture {
  readonly parts: readonly KeptPart[];
  readonly aspect: number;
}

export interface KeepPlan {
  pictures: readonly KeptPicture[];
  cuts: readonly KeptPart[];
  tops: readonly number[];
  cropped: boolean;
  strips: number;
  needed: number;
}

interface Span {
  cut: StripCut;
  top: number;
  bottom: number;
}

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
    const minWidth = Math.max(1, Math.min(KEEP_MIN_WIDTH_PX, ...next.map(width)));
    if (run.length > 0 && bottom - top > tallestAt(minWidth)) {
      runs.push(run);
      run = [span];
    } else run = next;
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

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
  const runs = joinSpans(spans, input.widths);
  const keptRuns = runs.slice(0, MAX_RECEIPT_PICTURES);
  const kept = keptRuns.map((run) => pictureOf(run, input.aspects));
  const joinedTops = keptRuns.map((run) => Math.min(...run.map((s) => s.top)));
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

function onPicture(box: NormBox, part: KeptPart, picture: KeptPicture): NormBox | null {
  const rebased = rebaseBox(box, part);
  if (rebased === null || !(picture.aspect > 0)) return null;
  const y = (v: number) => (part.offset + v * part.height) / picture.aspect;
  return { x0: rebased.x0, y0: y(rebased.y0), x1: rebased.x1, y1: y(rebased.y1) };
}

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

export function positionBoxes(position: ReceiptLinePosition): { box: NormBox; coupon?: NormBox } {
  return {
    box: fromStoredBox(position.box),
    ...(position.coupon === undefined ? {} : { coupon: fromStoredBox(position.coupon) }),
  };
}

export function keptCount(
  pictures: number,
  originals: number,
): { count: number; originals: number; fits: boolean } {
  const withOriginals = pictures + originals <= MAX_ATTACHMENTS_PER_OWNER;
  const kept = withOriginals ? originals : 0;
  return {
    count: pictures + kept,
    originals: kept,
    fits: pictures <= MAX_ATTACHMENTS_PER_OWNER,
  };
}
