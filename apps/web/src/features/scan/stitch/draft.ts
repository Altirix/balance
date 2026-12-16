import {
  layoutScanDraft,
  mergeReceiptPages,
  outlierItemIndexes,
  parseReceiptText,
  positionFromOcrLines,
  readReceiptLayout,
  stackReceiptPages,
  stackStrips,
  type ItemPosition,
  type NormBox,
  type OcrLine,
  type OcrPage,
  type PagePoint,
  type ReceiptLayoutPage,
  type StripPlacement,
} from '@balance/core';
import { ScanWarningCode, type ScanDraft, type ScanWarning } from '@balance/schema';
import { t } from '../../../i18n';
import { SCAN_STITCH_MIN_CODED_ROWS } from '../constants';
import type { ScanFailure } from '../failure';
import { REVIEW_NOTES, type ReviewMerge, type ReviewNote, type ReviewPieces } from '../review';
import type { PhotoRead } from './photos';

/*
 * The read pages of one receipt to one draft. Text, not pictures, is joined. With enough coded
 * item rows the layout reader merges the photos where they overlap and checks them against the
 * printed totals; with fewer, the plain text parser reads the lines in list order. The parts of a
 * PDF or a long screenshot follow one another with no overlap, so they are one page, read once.
 * Pure: no picture and no request.
 */

/**
 * Where one reading found its lines, by 0-based photo of the list. Display data only: no money
 * rule reads it. In memory only; the saved expense keeps its own stored form.
 */
export interface ScanPlaces {
  /** By draft item index: where the item was read, or null. */
  items: readonly (ItemPosition | null)[];
  /** The strips in receipt order with their top in the joined view (in strip widths). */
  placements: readonly StripPlacement[];
  /** The bottom of the totals block, or null when the reader found no total. */
  totalsEnd: PagePoint | null;
}

/** What the review shows beside the draft of an on-device reading. */
export interface DeviceReviewInfo {
  /** Item indexes to check against the receipt. */
  checkItems: number[];
  /** Text of the lines to check (cut short). */
  checkLines: string[];
  /** Parser warnings that have no place in the server warning list. */
  notes: ReviewNote[];
  /** True when the app should offer the server (low confidence or few items). */
  suggestServer: boolean;
  /** Reader messages for the whole receipt, such as a derived total. Absent or empty for none. */
  readerNotes?: string[];
}

/** An on-device reading of the receipt, as the review takes it. */
export interface DeviceDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  /** What the join of several parts tells the review. Absent for the scan of one photo. */
  merge?: ReviewMerge;
  /** Where each item was read, by photo of the list. */
  places?: ScanPlaces;
}

/** Parts of one PDF or one long screenshot: joined in order, with no overlap search. */
export interface StitchPieces {
  review: ReviewPieces;
}

export type Assembled = ({ kind: 'done' } & DeviceDraft) | { kind: 'failed'; failure: ScanFailure };

/** The plain reader offers the server under this mean confidence (0 to 100)... */
const LOW_MEAN_CONFIDENCE = 70;
/** ...with fewer items than this... */
const FEW_ITEMS = 2;
/** ...or when at least this share of the items (percent) is to check. */
const CHECK_SHARE_PERCENT = 50;
/** The review lists at most this many lines to check, each cut at this many characters. */
const CHECK_LINES_MAX = 8;
const CHECK_LINE_CHARS = 60;

/** The page that stands for a photo that gave no lines: it keeps the numbers of the others. */
const EMPTY_PAGE: ReceiptLayoutPage = {
  lines: [],
  hasEnd: false,
  codedRows: 0,
  totals: {
    totalMinor: null,
    totalExclMinor: null,
    taxMinor: null,
    paymentMinor: null,
    itemsSold: null,
    savingsMinor: null,
    couponCount: null,
    taxGroups: [],
  },
};

const NOT_RECEIPT: Assembled = { kind: 'failed', failure: { kind: 'not_receipt' } };

/** One reading before it is told how it was joined. */
interface Drafted {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  messages: string[];
  places: ScanPlaces;
}

interface Readable {
  ocr: OcrPage;
  layout: ReceiptLayoutPage;
  photo: number;
}

/** The warnings with the outlier rule of the server scan: a line far above the others. */
function withOutliers(warnings: readonly ScanWarning[], draft: ScanDraft): ScanWarning[] {
  const lines = draft.items.map((item) => item.line_minor);
  const outliers = outlierItemIndexes(lines).map((index): ScanWarning => {
    return { code: 'item_amount_outlier', index };
  });
  return [...warnings, ...outliers];
}

/** The coded layout pages merged and checked against the printed totals. Null with no item. */
function codedDraft(
  pages: readonly ReceiptLayoutPage[],
  currency: string,
  join: typeof mergeReceiptPages,
  reported: (warning: { code: string; pages?: readonly number[] }) => boolean = () => true,
): Drafted | null {
  const merged = join(pages, { currency });
  const built = layoutScanDraft(merged, { currency });
  if (built.draft.items.length === 0) return null;
  return {
    draft: built.draft,
    warnings: withOutliers(built.warnings, built.draft),
    info: { checkItems: [], checkLines: [], notes: [], suggestServer: false, readerNotes: [] },
    messages: built.mergeWarnings.filter(reported).map((w) => w.message),
    places: {
      items: built.item_positions,
      placements: merged.placements,
      totalsEnd: merged.totalsEnd,
    },
  };
}

function cut(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > CHECK_LINE_CHARS ? `${flat.slice(0, CHECK_LINE_CHARS)}...` : flat;
}

const isReviewNote = (code: string): code is ReviewNote =>
  (REVIEW_NOTES as readonly string[]).includes(code);

/** The page read by the plain text parser, with the lines to check. Null with no item. */
function plainDraft(
  page: OcrPage,
  currency: string,
  placesOf: (result: ReturnType<typeof parseReceiptText>) => ScanPlaces,
): Drafted | null {
  const result = parseReceiptText(page, { currency, locale: 'en' });
  const items = result.draft.items.length;
  if (items === 0) return null;
  const warnings: ScanWarning[] = [];
  for (const w of result.warnings) {
    if (!ScanWarningCode.safeParse(w.code).success) continue;
    warnings.push({
      code: w.code as ScanWarning['code'],
      ...(w.index === undefined ? {} : { index: w.index }),
      ...(w.difference_minor === undefined ? {} : { difference_minor: w.difference_minor }),
      ...(w.field === undefined ? {} : { field: w.field }),
    });
  }
  const { mean, check_items: checkItems, check_lines: checkLines } = result.confidence;
  const lowShare = (checkItems.length * 100) / items >= CHECK_SHARE_PERCENT;
  return {
    draft: result.draft,
    warnings: withOutliers(warnings, result.draft),
    info: {
      checkItems: [...checkItems],
      checkLines: checkLines
        .slice(0, CHECK_LINES_MAX)
        .map((i) => cut(page.lines[i]?.text ?? ''))
        .filter((text) => text !== ''),
      notes: [...new Set(result.warnings.map((w) => w.code).filter(isReviewNote))],
      suggestServer: items < FEW_ITEMS || (mean !== null && mean < LOW_MEAN_CONFIDENCE) || lowShare,
      readerNotes: [],
    },
    messages: [],
    places: placesOf(result),
  };
}

/**
 * Places of the plain reader on lines of photos joined in list order: each item takes the box of
 * its lines on the first photo among them. Strips are stacked in list order (no overlap was
 * measured on this path), and the totals end is the first one in that order.
 */
export function joinedPlaces(
  photos: readonly { photo: number; page: OcrPage }[],
  itemLines: readonly (readonly number[])[],
  totalsEnds: readonly (number | null)[],
): ScanPlaces {
  const lines = photos.flatMap(({ photo, page }) =>
    page.lines.map((line) => ({ photo, line, width: page.width ?? 0, height: page.height ?? 0 })),
  );
  const items = itemLines.map((indexes) =>
    positionFromOcrLines(indexes, (i) => {
      const at = lines[i];
      if (at === undefined) return null;
      return { page: at.photo, box: at.line.bbox ?? null, width: at.width, height: at.height };
    }),
  );
  const shapes = photos.flatMap(({ photo, page }) => {
    const width = page.width ?? 0;
    const height = page.height ?? 0;
    return width > 0 && height > 0 ? [{ page: photo, aspect: height / width }] : [];
  });
  const end = photos.findIndex((_, k) => (totalsEnds[k] ?? null) !== null);
  const totalsEnd = end < 0 ? null : { page: photos[end]?.photo ?? 0, y: totalsEnds[end] ?? 0 };
  return { items, placements: stackStrips(shapes), totalsEnd };
}

/** The photos read by the layout reader when they hold item codes, else by the plain reader. */
function photosDraft(
  readable: readonly Readable[],
  photos: readonly { read: PhotoRead | null }[],
  currency: string,
): Drafted | null {
  const coded = readable.reduce((n, r) => n + r.layout.codedRows, 0);
  if (coded >= SCAN_STITCH_MIN_CODED_ROWS) {
    const pages = photos.map((p) => (p.read?.kind === 'ok' ? p.read.layout : EMPTY_PAGE));
    const bad = new Set(photos.flatMap((p, i) => (p.read?.kind === 'ok' ? [] : [i])));
    // A photo that failed is reported by its own line, not twice.
    const reported = (w: { code: string; pages?: readonly number[] }) =>
      !(w.code === 'page_empty' && (w.pages ?? []).every((page) => bad.has(page)));
    const made = codedDraft(pages, currency, mergeReceiptPages, reported);
    if (made !== null) return made;
  }
  const [only] = readable;
  const page =
    readable.length === 1 && only !== undefined
      ? only.ocr
      : { lines: readable.flatMap((r) => r.ocr.lines) };
  const placesOf = (result: { item_lines: readonly (readonly number[])[] }) =>
    joinedPlaces(
      readable.map((r) => ({ photo: r.photo, page: r.ocr })),
      result.item_lines,
      readable.map((r) => r.layout.totalsEnd ?? null),
    );
  const made = plainDraft(page, currency, placesOf);
  if (made !== null && readable.length > 1) made.messages = [t.scan.stitch.joinedNote];
  return made;
}

/** Where one part sits in the joined page, in pixels of the joined page. */
interface PieceFrame {
  photo: number;
  top: number;
  height: number;
}

export interface JoinedPieces {
  /** The joined page. Boxes only when every part has a size. */
  page: OcrPage;
  frames: PieceFrame[];
}

/**
 * The lines of the parts as one page, in list order: each part's boxes are scaled to the width
 * of the first part and moved below the part before. With a part of no size, no line has a box.
 */
export function joinPieces(parts: readonly { photo: number; ocr: OcrPage }[]): JoinedPieces {
  const sized =
    parts.length > 0 && parts.every((p) => (p.ocr.width ?? 0) > 0 && (p.ocr.height ?? 0) > 0);
  const width = sized ? (parts[0]?.ocr.width ?? 0) : 0;
  const lines: OcrLine[] = [];
  const frames: PieceFrame[] = [];
  let top = 0;
  for (const { photo, ocr } of parts) {
    const scale = sized ? width / (ocr.width ?? 1) : 1;
    const height = sized ? (ocr.height ?? 0) * scale : 0;
    for (const { bbox, ...line } of ocr.lines) {
      if (!sized || bbox === undefined || bbox === null) {
        lines.push(line);
        continue;
      }
      const y = (v: number) => v * scale + top;
      lines.push({
        ...line,
        bbox: { x0: bbox.x0 * scale, x1: bbox.x1 * scale, y0: y(bbox.y0), y1: y(bbox.y1) },
      });
    }
    frames.push({ photo, top, height });
    top += height;
  }
  return { page: sized ? { lines, width, height: top } : { lines }, frames };
}

/** The part a joined height (pixels) is on, or null. */
function frameAt(frames: readonly PieceFrame[], y: number): PieceFrame | null {
  const found = frames.find((f) => y >= f.top && y < f.top + f.height);
  if (found !== undefined) return found;
  const last = frames[frames.length - 1];
  return last !== undefined && y >= last.top + last.height - 1e-6 ? last : null;
}

/** A height normalised on the joined page, normalised on its part instead. */
function onPart(y: number, total: number, frame: PieceFrame): number {
  return Math.min(1, Math.max(0, (y * total - frame.top) / frame.height));
}

/** A box normalised on the joined page, normalised on its part instead. */
function boxOnPart(box: NormBox, total: number, frames: readonly PieceFrame[]) {
  const frame = frameAt(frames, ((box.y0 + box.y1) / 2) * total);
  if (frame === null || !(frame.height > 0)) return null;
  const y0 = onPart(box.y0, total, frame);
  return { photo: frame.photo, box: { ...box, y0, y1: onPart(box.y1, total, frame) } };
}

/** The places of the joined page (all on page 0) given back to the parts. */
export function placesOnParts(places: ScanPlaces, joined: JoinedPieces): ScanPlaces {
  const total = joined.page.height ?? 0;
  const width = joined.page.width ?? 0;
  if (!(total > 0) || !(width > 0)) {
    return { items: places.items.map(() => null), placements: [], totalsEnd: null };
  }
  const items = places.items.map((p): ItemPosition | null => {
    const main = p === null ? null : boxOnPart(p.box, total, joined.frames);
    if (p === null || main === null) return null;
    const coupon = p.coupon === undefined ? null : boxOnPart(p.coupon, total, joined.frames);
    return {
      page: main.photo,
      box: main.box,
      ...(coupon !== null && coupon.photo === main.photo ? { coupon: coupon.box } : {}),
    };
  });
  const placements = stackStrips(
    joined.frames.map((f) => ({ page: f.photo, aspect: f.height / width })),
  );
  const end = places.totalsEnd;
  const frame = end === null ? null : frameAt(joined.frames, end.y * total);
  const totalsEnd =
    end === null || frame === null || !(frame.height > 0)
      ? null
      : { page: frame.photo, y: Math.min(1, (end.y * total - frame.top) / frame.height) };
  return { items, placements, totalsEnd };
}

/** Places of the plain reader on the joined page (page 0), for `placesOnParts`. */
function onJoinedPage(result: ReturnType<typeof parseReceiptText>): ScanPlaces {
  const end = result.layout.totalsEnd ?? null;
  return {
    items: result.item_positions,
    placements: [],
    totalsEnd: end === null ? null : { page: 0, y: end },
  };
}

/** The parts of a PDF or a long screenshot read once as one page, with no join note. */
function piecesDraft(readable: readonly Readable[], currency: string): Drafted | null {
  const joined = joinPieces(readable);
  const layout = readReceiptLayout(joined.page, { currency, locale: 'en' }, 0);
  const made =
    (layout.codedRows >= SCAN_STITCH_MIN_CODED_ROWS
      ? codedDraft([layout], currency, stackReceiptPages)
      : null) ?? plainDraft(joined.page, currency, onJoinedPage);
  if (made !== null) made.places = placesOnParts(made.places, joined);
  return made;
}

/**
 * The draft of photos that were all read (or failed). `failed` when no photo gave text, or the
 * text holds no item. `single`: the scan of one photo, which has no merge to tell and keeps the
 * offer of the server and the reader's own notes. Pure.
 */
export function assembleStitch(
  photos: readonly { read: PhotoRead | null }[],
  currency: string,
  pieces: StitchPieces | null = null,
  single = false,
): Assembled {
  const readable: Readable[] = [];
  const unreadable: ReviewMerge['unreadable'] = [];
  photos.forEach(({ read }, i) => {
    if (read?.kind === 'ok') readable.push({ ocr: read.ocr, layout: read.layout, photo: i });
    else unreadable.push({ photo: i + 1, reason: read?.failure.kind ?? 'unknown' });
  });
  if (readable.length === 0) {
    const bad = photos.find((p) => p.read?.kind === 'bad')?.read;
    return bad?.kind === 'bad' ? { kind: 'failed', failure: bad.failure } : NOT_RECEIPT;
  }
  const made =
    pieces === null ? photosDraft(readable, photos, currency) : piecesDraft(readable, currency);
  if (made === null) return NOT_RECEIPT;
  const { messages, ...drafted } = made;
  const reading = { kind: 'done' as const, ...drafted };
  if (single && pieces === null) {
    return { ...reading, info: { ...made.info, readerNotes: messages } };
  }
  return {
    ...reading,
    info: { ...made.info, suggestServer: false },
    merge: {
      photos: photos.length,
      unreadable,
      messages,
      ...(pieces === null ? {} : { pieces: pieces.review }),
    },
  };
}
