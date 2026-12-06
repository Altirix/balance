import {
  outlierItemIndexes,
  parseReceiptText,
  readReceiptLayout,
  type OcrPage,
  type ReceiptLayoutPage,
  type ReceiptTextWarning,
} from '@balance/core';
import { ScanWarningCode, type ScanDraft, type ScanWarning } from '@balance/schema';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { SCAN_STITCH_MIN_CODED_ROWS } from '../constants';
import { failureFromImageError, type ScanFailure } from '../failure';
import { draftFromLayout } from '../layout-draft';
import { readPhoto, type PageDeps, type PreparedPhoto } from '../stitch/read-page';
import { ReaderDownloadError, type downloadReader } from './assets';
import {
  OCR_CHECK_LINE_CHARS,
  OCR_CHECK_LINES_MAX,
  OCR_CHECK_SHARE_PERCENT,
  OCR_FEW_ITEMS,
  OCR_LOW_MEAN_CONFIDENCE,
  OCR_MAX_SIDE,
} from './constants';
import { deviceEngine, deviceReader } from './device';
import { OcrError, type OcrEngine } from './engine';
import { ocrScale, prepareForOcr } from './prepare';
import { onePhotoPlaces, type ScanPlaces } from '../places';

/** Where an on-device scan is. `download` has a share from 0 to 1, `reading` too. */
export type DeviceStage = 'preparing' | 'download' | 'loading' | 'reading';

/** Warnings that only the text parser gives (the five new codes). */
export type DeviceNote =
  'low_confidence' | 'line_unparsed' | 'amount_corrected' | 'subtotal_mismatch' | 'input_truncated';

/** What the review shows beside the draft of an on-device scan. */
export interface DeviceReviewInfo {
  /** Item indexes to check against the receipt. */
  checkItems: number[];
  /** Text of the lines to check (cut short). */
  checkLines: string[];
  /** Parser warnings that have no place in the server warning list. */
  notes: DeviceNote[];
  /** True when the app should offer the server (low confidence or few items). */
  suggestServer: boolean;
  /**
   * Plain English messages of the reader for the whole receipt, such as a derived total or a
   * repaired tax code. Shown in the summary of the review. Absent or empty for none.
   */
  readerNotes?: string[];
}

export type DeviceOutcome =
  | {
      kind: 'done';
      draft: ScanDraft;
      warnings: ScanWarning[];
      info: DeviceReviewInfo;
      /** Where each item was read (13.5). Absent: no positions. */
      places?: ScanPlaces;
    }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

export interface DeviceScanInput {
  file: Blob;
  /** Currency of the group: it sets the decimal places. */
  currency: string;
  signal: AbortSignal;
  onStage: (stage: DeviceStage, share: number | null) => void;
  /**
   * Asks for the picture the reader read, for a viewer (see `PreparedPhoto`). Only made when
   * given; in memory only.
   */
  onPrepared?: (prepared: PreparedPhoto) => void;
}

export interface DeviceScanDeps extends Pick<
  PageDeps,
  'decode' | 'encode' | 'yieldToUi' | 'readings'
> {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  prepareForOcr?: (image: Blob) => Promise<Blob>;
  isCached?: () => Promise<boolean>;
  download?: typeof downloadReader;
  engine?: OcrEngine;
  online?: () => boolean;
}

const NOTES: readonly DeviceNote[] = [
  'low_confidence',
  'line_unparsed',
  'amount_corrected',
  'subtotal_mismatch',
  'input_truncated',
];

function cut(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > OCR_CHECK_LINE_CHARS ? `${flat.slice(0, OCR_CHECK_LINE_CHARS)}...` : flat;
}

/** What the review needs from one reading of text. */
export interface DeviceDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  /** Where each item was read (02 Architecture 13.5). Empty when the page has no size. */
  places?: ScanPlaces;
}

/** Warnings of the server list and the parser notes, split. */
function splitWarnings(source: readonly ReceiptTextWarning[]): {
  warnings: ScanWarning[];
  notes: Set<DeviceNote>;
} {
  const warnings: ScanWarning[] = [];
  const notes = new Set<DeviceNote>();
  for (const w of source) {
    if (ScanWarningCode.safeParse(w.code).success) {
      warnings.push({
        code: w.code as ScanWarning['code'],
        ...(w.index === undefined ? {} : { index: w.index }),
        ...(w.difference_minor === undefined ? {} : { difference_minor: w.difference_minor }),
        ...(w.field === undefined ? {} : { field: w.field }),
      });
    } else if ((NOTES as readonly string[]).includes(w.code)) {
      notes.add(w.code as DeviceNote);
    }
  }
  return { warnings, notes };
}

/**
 * The draft and the review info of one page of text: the core text parser, the outlier rule of
 * the server scan, and the lines to check. Null when the text holds no item. Pure.
 */
export function draftFromPage(
  page: OcrPage,
  currency: string,
  /** Places of joined photos from the item lines. Default: the page is one photo (photo 0). */
  placesOf?: (itemLines: readonly (readonly number[])[]) => ScanPlaces,
): DeviceDraft | null {
  const result = parseReceiptText(page, { currency, locale: 'en' });
  if (result.draft.items.length === 0) return null;
  const { warnings, notes } = splitWarnings(result.warnings);
  // The parser does not judge line sizes: the same outlier rule as the server scan (M5 review, U11).
  for (const index of outlierItemIndexes(result.draft.items.map((item) => item.line_minor))) {
    warnings.push({ code: 'item_amount_outlier', index });
  }
  const checkLines = result.confidence.check_lines.slice(0, OCR_CHECK_LINES_MAX).flatMap((i) => {
    const text = cut(page.lines[i]?.text ?? '');
    return text === '' ? [] : [text];
  });
  const items = result.draft.items.length;
  const mean = result.confidence.mean;
  const lowShare = (result.confidence.check_items.length * 100) / items >= OCR_CHECK_SHARE_PERCENT;
  const suggestServer =
    items < OCR_FEW_ITEMS || (mean !== null && mean < OCR_LOW_MEAN_CONFIDENCE) || lowShare;
  return {
    draft: result.draft,
    warnings,
    info: {
      checkItems: [...result.confidence.check_items],
      checkLines,
      notes: [...notes],
      suggestServer,
      readerNotes: [],
    },
    places:
      placesOf === undefined
        ? onePhotoPlaces(result.item_positions, page, result.layout.totalsEnd ?? null)
        : placesOf(result.item_lines),
  };
}

/**
 * One photo through the page reader of the stitch (straight paper, the preparation of the
 * engine, readings that vote for Tesseract). The photo is already upright and small.
 */
async function readPrepared(
  input: DeviceScanInput,
  prepared: PreparedImage,
  engine: OcrEngine,
  deps: DeviceScanDeps,
): Promise<Awaited<ReturnType<typeof readPhoto>>> {
  return readPhoto(
    {
      file: prepared.blob,
      currency: input.currency,
      index: 0,
      signal: input.signal,
      onStage: input.onStage,
      ...(input.onPrepared === undefined ? {} : { onPrepared: input.onPrepared }),
    },
    {
      ...(deps.decode === undefined ? {} : { decode: deps.decode }),
      ...(deps.encode === undefined ? {} : { encode: deps.encode }),
      ...(deps.yieldToUi === undefined ? {} : { yieldToUi: deps.yieldToUi }),
      ...(deps.readings === undefined ? {} : { readings: deps.readings }),
      // The photo is already upright and small: it is not prepared twice.
      prepare: () => Promise.resolve(prepared),
      engine,
    },
  );
}

/** The draft of a read page with coded rows, from its layout. Null when it gives no item. */
function codedDraft(layout: ReceiptLayoutPage, currency: string): DeviceDraft | null {
  const made = draftFromLayout([layout], currency);
  if (made === null) return null;
  return {
    draft: made.built.draft,
    warnings: made.warnings,
    info: {
      checkItems: [],
      checkLines: [],
      notes: [],
      suggestServer: false,
      readerNotes: made.built.mergeWarnings.map((w) => w.message),
    },
    places: made.places,
  };
}

/**
 * One scan on the device (D33): the existing image pipeline, then the reader of the device.
 * PaddleOCR reads the straightened grey photo once; Tesseract reads a grey and larger copy, and
 * a photo with coded rows again the stitch way. Then the parsers of core. The image goes nowhere:
 * this function makes no request but the first download of the reader files from the app's own
 * origin. Never throws.
 */
export async function runOnDevice(
  input: DeviceScanInput,
  deps: DeviceScanDeps = {},
): Promise<DeviceOutcome> {
  const engine = deps.engine ?? deviceEngine;
  const { signal } = input;
  const failed = (failure: ScanFailure): DeviceOutcome => ({ kind: 'failed', failure });
  const imageFailure = (error: unknown): DeviceOutcome =>
    failed(error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' });
  try {
    input.onStage('preparing', null);
    let prepared: PreparedImage;
    try {
      prepared = await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(input.file, {
        maxSide: OCR_MAX_SIDE,
      });
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      return imageFailure(error);
    }
    if (signal.aborted) return { kind: 'cancelled' };

    const cached = await (deps.isCached ?? (() => deviceReader.isCached()))();
    if (!cached) {
      const online = (deps.online ?? (() => navigator.onLine))();
      if (!online) return failed({ kind: 'reader_offline' });
      input.onStage('download', 0);
      try {
        await (deps.download ?? ((o) => deviceReader.download(o)))({
          signal,
          onProgress: (share) => input.onStage('download', share),
        });
      } catch (error) {
        if (signal.aborted) return { kind: 'cancelled' };
        const offline = !(deps.online ?? (() => navigator.onLine))();
        return failed({
          kind:
            offline && error instanceof ReaderDownloadError ? 'reader_offline' : 'reader_download',
        });
      }
    }
    if (signal.aborted) return { kind: 'cancelled' };

    // PaddleOCR reads each photo once, straightened and grey: the page reader of the stitch,
    // then the layout of a coded receipt or the plain parser.
    if (engine.kind === 'paddle') {
      const out = await readPrepared(input, prepared, engine, deps);
      if (out.kind === 'cancelled') return { kind: 'cancelled' };
      if (out.kind === 'bad') return failed(out.failure);
      if (out.layout.codedRows >= SCAN_STITCH_MIN_CODED_ROWS) {
        const made = codedDraft(out.layout, input.currency);
        if (made !== null) return { kind: 'done', ...made };
      }
      const plain = draftFromPage(out.ocr, input.currency);
      if (plain === null) return failed({ kind: 'not_receipt' });
      return { kind: 'done', ...plain };
    }

    // Tesseract: a grey and larger copy first.
    let image: Blob;
    try {
      image = await (deps.prepareForOcr ?? prepareForOcr)(prepared.blob);
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      return imageFailure(error);
    }
    if (signal.aborted) return { kind: 'cancelled' };
    const scale = ocrScale(prepared.width, prepared.height);
    const plainSize = {
      width: Math.max(1, Math.round(prepared.width * scale)),
      height: Math.max(1, Math.round(prepared.height * scale)),
    };
    const plainPicture: PreparedPhoto = {
      index: 0,
      image,
      ...plainSize,
      steps: ['grey', 'scaled'],
      outline: null,
      photoWidth: prepared.width,
      photoHeight: prepared.height,
      engine: 'tesseract',
    };
    input.onPrepared?.(plainPicture);

    let page: OcrPage;
    try {
      page = await engine.recognize(image, {
        signal,
        onLoading: () => input.onStage('loading', null),
        onReading: (share) => input.onStage('reading', share),
      });
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      const code = error instanceof OcrError ? error.code : 'failed';
      if (code === 'aborted') return { kind: 'cancelled' };
      if (code === 'timeout') return failed({ kind: 'reader_timeout' });
      if (code === 'memory') return failed({ kind: 'reader_memory' });
      if (code === 'load') return failed({ kind: 'reader_download' });
      return failed({ kind: 'unknown' });
    }
    if (page.lines.length === 0) return failed({ kind: 'reader_no_text' });
    // The size of the picture read makes each line's box a normalised position (13.5).
    page = { ...page, ...plainSize };

    // A page with coded item rows is read again the better way (straight paper, pen strokes
    // removed, readings that vote). A page with no codes keeps the plain parser, as it was.
    const coded = readReceiptLayout(page, { currency: input.currency, locale: 'en' }, 0).codedRows;
    if (coded >= SCAN_STITCH_MIN_CODED_ROWS) {
      const out = await readPrepared(input, prepared, engine, deps);
      if (out.kind === 'cancelled') return { kind: 'cancelled' };
      if (out.kind === 'ok') {
        const upgraded = codedDraft(out.layout, input.currency);
        if (upgraded !== null) return { kind: 'done', ...upgraded };
      }
      // The plain reading stays: its positions are on the plain picture, so that is the one shown.
      input.onPrepared?.(plainPicture);
    }
    const read = draftFromPage(page, input.currency);
    if (read === null) return failed({ kind: 'not_receipt' });
    return { kind: 'done', ...read };
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : failed({ kind: 'unknown' });
  }
}
