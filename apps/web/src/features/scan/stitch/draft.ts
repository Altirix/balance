import { outlierItemIndexes } from '@balance/core';
import {
  EMPTY_TOTALS,
  layoutScanDraft,
  mergeReceiptPages,
  normaliseBox,
  readReceiptLayout,
  stackReceiptPages,
  stackStrips,
  unionBox,
  type ItemPosition,
  type LayoutScanDraft,
  type MergedReceipt,
  type NormBox,
  type OcrLine,
  type OcrPage,
  type PagePoint,
  type ReceiptLayoutPage,
  type StripPlacement,
} from '@balance/receipt-reader';
import {
  SCAN_OCR_MAX_BYTES,
  SCAN_OCR_MAX_LINES,
  type ScanDraft,
  type ScanOcrLines,
  type ScanWarning,
} from '@balance/schema';
import type { ScanFailure } from '../failure';
import type { ReviewMerge, ReviewNote, ReviewPieces } from '../review';
import type { PhotoRead } from './photos';

// The read pages of one receipt to one draft. Text, not pictures, is joined: the layout reader
// merges the photos where they overlap. The parts of a PDF or a long screenshot follow one another
// with no overlap, so they are one page, read once. Pure.

export interface ScanPlaces {
  items: readonly (ItemPosition | null)[];
  placements: readonly StripPlacement[];
  totalsEnd: PagePoint | null;
}

export interface DeviceReviewInfo {
  checkItems: number[];
  checkLines: string[];
  unreadLines?: string[];
  notes: ReviewNote[];
  /** No printed total, items that do not add up, or no item line read: offer the server. */
  suggestServer: boolean;
  readerNotes?: string[];
}

interface DeviceDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  merge?: ReviewMerge;
  places?: ScanPlaces;
  ocr?: ScanOcr;
}

export interface StitchPieces {
  review: ReviewPieces;
}

export type Assembled = ({ kind: 'done' } & DeviceDraft) | { kind: 'failed'; failure: ScanFailure };

const CHECK_LINES_MAX = 8;
const CHECK_LINE_CHARS = 60;

const EMPTY_PAGE: ReceiptLayoutPage = { lines: [], hasEnd: false, totals: EMPTY_TOTALS };

const NOT_RECEIPT: Assembled = { kind: 'failed', failure: { kind: 'not_receipt' } };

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

export interface ScanOcr {
  lines: ScanOcrLines;
  places: readonly ({ photo: number; box: NormBox } | null)[];
}

export function ocrOfPhotos(pages: readonly { photo: number; ocr: OcrPage }[]): ScanOcr | null {
  const lines: string[] = [];
  const places: ScanOcr['places'][number][] = [];
  // The JSON array: two brackets, then each line with its quotes and a comma.
  let bytes = 2;
  const encoder = new TextEncoder();
  for (const { photo, ocr } of pages) {
    for (const line of ocr.lines) {
      const text = line.text.trim();
      if (text === '') continue;
      bytes += encoder.encode(JSON.stringify(text)).byteLength + 1;
      if (lines.length >= SCAN_OCR_MAX_LINES || bytes > SCAN_OCR_MAX_BYTES) {
        return lines.length > 0 ? { lines, places } : null;
      }
      const box =
        line.bbox === undefined || line.bbox === null
          ? null
          : normaliseBox(line.bbox, ocr.width ?? 0, ocr.height ?? 0);
      lines.push(text);
      places.push(box === null ? null : { photo, box });
    }
  }
  return lines.length > 0 ? { lines, places } : null;
}

/**
 * Where each server item was read: the boxes of the OCR lines named for it, joined on the first
 * photo among them (a line of another photo is left out).
 */
export function placesOfLines(
  itemLines: readonly (readonly number[])[],
  ocr: ScanOcr,
): (ItemPosition | null)[] {
  return itemLines.map((numbers) => {
    let photo: number | null = null;
    let box: NormBox | null = null;
    for (const n of numbers) {
      const place = ocr.places[n];
      if (place === undefined || place === null) continue;
      photo ??= place.photo;
      if (place.photo !== photo) continue;
      box = box === null ? place.box : unionBox(box, place.box);
    }
    return photo === null || box === null ? null : { page: photo, box };
  });
}

function withOutliers(warnings: readonly ScanWarning[], draft: ScanDraft): ScanWarning[] {
  const outliers = outlierItemIndexes(draft.items.map((item) => item.line_minor));
  return [
    ...warnings,
    ...outliers.map((index): ScanWarning => ({ code: 'item_amount_outlier', index })),
  ];
}

const shortList = (texts: readonly string[]) =>
  texts
    .map((text) => {
      const flat = text.replace(/\s+/g, ' ').trim();
      return flat.length > CHECK_LINE_CHARS ? `${flat.slice(0, CHECK_LINE_CHARS)}...` : flat;
    })
    .filter((text) => text !== '')
    .slice(0, CHECK_LINES_MAX);

type PageText = (page: number) => OcrPage | undefined;

function reviewInfo(
  merged: MergedReceipt,
  built: LayoutScanDraft,
  pages: readonly { page: number; layout: ReceiptLayoutPage }[],
  textOf: PageText,
): DeviceReviewInfo {
  const checkItems = [...built.check_items];
  const lineText = (page: number, line: number) => textOf(page)?.lines[line]?.text ?? '';
  const itemTexts = checkItems.flatMap((i) =>
    (built.item_lines[i] ?? []).flatMap((k) => {
      const line = merged.lines[k];
      return line === undefined ? [] : line.sourceLines.map((n) => lineText(line.page, n));
    }),
  );
  const unread = pages.flatMap(({ page, layout }) =>
    (layout.unread ?? []).map((n) => lineText(page, n)),
  );
  const notes: ReviewNote[] = [];
  if (checkItems.length > 0) notes.push('low_confidence');
  if (built.item_lines.some((lines) => lines.some((k) => merged.lines[k]?.corrected === true))) {
    notes.push('amount_corrected');
  }
  if (unread.length > 0) notes.push('line_unparsed');
  if (built.subtotal_gap !== null) notes.push('subtotal_mismatch');
  // No item line was read: the draft is only the printed total.
  const totalOnly = built.item_lines.every((lines) => lines.length === 0);
  const offTotal = built.warnings.some(
    (w) => w.code === 'total_mismatch' || w.code === 'total_missing',
  );
  return {
    checkItems,
    checkLines: shortList([...itemTexts, ...unread]),
    unreadLines: shortList(unread),
    notes,
    // Items that add up to the printed total need no help, even with a line read unsure.
    suggestServer: offTotal || built.subtotal_gap !== null || totalOnly,
    readerNotes: [],
  };
}

function readDraft(
  pages: readonly { page: number; layout: ReceiptLayoutPage }[],
  join: () => MergedReceipt,
  currency: string,
  textOf: PageText,
  reported: (warning: { code: string; pages?: readonly number[] }) => boolean = () => true,
): Drafted | null {
  const merged = join();
  const built = layoutScanDraft(merged, { currency });
  if (built.draft.items.length === 0) return null;
  const printed = pages.flatMap(({ layout }) => layout.currencies ?? []);
  const differs: ScanWarning[] = printed.some((code) => code !== currency)
    ? [{ code: 'currency_differs' }]
    : [];
  return {
    draft: built.draft,
    warnings: withOutliers([...built.warnings, ...differs], built.draft),
    info: reviewInfo(merged, built, pages, textOf),
    messages: built.mergeWarnings.filter(reported).map((w) => w.message),
    places: {
      items: built.item_positions,
      placements: merged.placements,
      totalsEnd: merged.totalsEnd,
    },
  };
}

function photosDraft(
  readable: readonly Readable[],
  photos: readonly { read: PhotoRead | null }[],
  currency: string,
): Drafted | null {
  const pages = photos.map((p) => (p.read?.kind === 'ok' ? p.read.layout : EMPTY_PAGE));
  const bad = new Set(photos.flatMap((p, i) => (p.read?.kind === 'ok' ? [] : [i])));
  // A photo that failed is reported by its own line, not twice.
  const reported = (w: { code: string; pages?: readonly number[] }) =>
    !(w.code === 'page_empty' && (w.pages ?? []).every((page) => bad.has(page)));
  return readDraft(
    readable.map((r) => ({ page: r.photo, layout: r.layout })),
    () => mergeReceiptPages(pages, { currency }),
    currency,
    (page) => readable.find((r) => r.photo === page)?.ocr,
    reported,
  );
}

interface PieceFrame {
  photo: number;
  top: number;
  height: number;
}

interface JoinedPieces {
  page: OcrPage;
  frames: PieceFrame[];
}

/** The parts as one page: boxes scaled to the first part's width, each part below the last. */
function joinPieces(parts: readonly { photo: number; ocr: OcrPage }[]): JoinedPieces {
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

function frameAt(frames: readonly PieceFrame[], y: number): PieceFrame | null {
  const found = frames.find((f) => y >= f.top && y < f.top + f.height);
  if (found !== undefined) return found;
  const last = frames[frames.length - 1];
  return last !== undefined && y >= last.top + last.height - 1e-6 ? last : null;
}

function onPart(y: number, total: number, frame: PieceFrame): number {
  return Math.min(1, Math.max(0, (y * total - frame.top) / frame.height));
}

function boxOnPart(box: NormBox, total: number, frames: readonly PieceFrame[]) {
  const frame = frameAt(frames, ((box.y0 + box.y1) / 2) * total);
  if (frame === null || !(frame.height > 0)) return null;
  const y0 = onPart(box.y0, total, frame);
  return { photo: frame.photo, box: { ...box, y0, y1: onPart(box.y1, total, frame) } };
}

function placesOnParts(places: ScanPlaces, joined: JoinedPieces): ScanPlaces {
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

function piecesDraft(readable: readonly Readable[], currency: string): Drafted | null {
  const joined = joinPieces(readable);
  const layout = readReceiptLayout(joined.page, { currency, locale: 'en' }, 0);
  const made = readDraft(
    [{ page: 0, layout }],
    () => stackReceiptPages([layout], { currency }),
    currency,
    () => joined.page,
  );
  if (made !== null) made.places = placesOnParts(made.places, joined);
  return made;
}

/**
 * The draft of photos that were all read (or failed). `single`: the scan of one photo, which has
 * no merge to tell and keeps the reader's own notes.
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
  const ocr = pieces === null ? ocrOfPhotos(readable) : null;
  const reading = { kind: 'done' as const, ...drafted, ...(ocr === null ? {} : { ocr }) };
  if (single && pieces === null) {
    return { ...reading, info: { ...made.info, readerNotes: messages } };
  }
  return {
    ...reading,
    // The server reads no PDF, so the parts of one get no offer.
    info: pieces === null ? made.info : { ...made.info, suggestServer: false },
    merge: {
      photos: photos.length,
      unreadable,
      messages,
      ...(pieces === null ? {} : { pieces: pieces.review }),
    },
  };
}
