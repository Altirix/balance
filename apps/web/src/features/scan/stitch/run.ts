import {
  readReceiptLayout,
  stackReceiptPages,
  type OcrPage,
  type ReceiptLayoutPage,
} from '@balance/core';
import type { ScanDraft, ScanWarning } from '@balance/schema';
import { t } from '../../../i18n';
import { SCAN_STITCH_MIN_CODED_ROWS } from '../constants';
import type { ScanFailure } from '../failure';
import { draftFromLayout } from '../layout-draft';
import { ReaderDownloadError, type DownloadOptions } from '../ocr/assets';
import { deviceReader } from '../ocr/device';
import { draftFromPage, type DeviceReviewInfo } from '../ocr/page-draft';
import type { DeviceStage } from '../ocr/run';
import { joinedPlaces, type ScanPlaces } from '../places';
import type { ReviewMerge, ReviewPieces } from '../review';
import { readPhoto, type PageDeps, type PreparedPhoto } from './read-page';
import type { PhotoRead, ScanPhoto } from './photos';
import { joinPieces, placesOnParts } from './pieces';

/*
 * Several photos of one receipt to one draft (04 Algorithms 3.10). The photos are read one at a
 * time. Text, not pictures, is joined: with at least `SCAN_STITCH_MIN_CODED_ROWS` coded item rows
 * the merge of core lines them up and checks them against the printed totals. A receipt with no
 * item codes goes through the plain text parser instead. A photo that cannot be read is reported
 * and skipped. Nothing here makes a request but the first download of the reader files.
 */

/** What an assembled stitch gives the review. */
export interface StitchDraft {
  draft: ScanDraft;
  warnings: ScanWarning[];
  info: DeviceReviewInfo;
  merge: ReviewMerge;
  /** Where each item was read, by photo of the list (02 Architecture 13.5). */
  places?: ScanPlaces;
}

export type StitchOutcome =
  | ({ kind: 'done' } & StitchDraft)
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

/** Where the run is: the stage, a share from 0 to 1 when known, and which photo. */
type StitchProgress = (
  stage: DeviceStage,
  share: number | null,
  photo: { index: number; count: number },
) => void;

export interface StitchInput {
  photos: readonly Pick<ScanPhoto, 'id' | 'file' | 'read'>[];
  currency: string;
  signal: AbortSignal;
  onStage: StitchProgress;
  /** Called as each photo is read, so a cancel keeps what was done. */
  onRead?: (id: string, read: PhotoRead) => void;
  /**
   * Asks for the picture the reader read of each photo, for a viewer (see `PreparedPhoto`). Only
   * made when given; in memory only.
   */
  onPrepared?: (id: string, prepared: PreparedPhoto) => void;
  /** Parts that follow one another with no overlap: the pages and strips of a PDF (13.6). */
  pieces?: StitchPieces;
}

/**
 * Parts of one PDF or one long screenshot: they are joined in order with no overlap search
 * (`stackReceiptPages`), and the review names where they came from.
 */
export interface StitchPieces {
  review: ReviewPieces;
}

export interface StitchDeps extends PageDeps {
  isCached?: () => Promise<boolean>;
  download?: (options: DownloadOptions) => Promise<void>;
  online?: () => boolean;
}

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

/**
 * The draft of photos that were all read (or failed). Pure. `failed` when no photo gave text, or
 * the text holds no item.
 */
export function assembleStitch(
  photos: readonly { read: PhotoRead | null }[],
  currency: string,
  pieces: StitchPieces | null = null,
): ({ kind: 'done' } & StitchDraft) | { kind: 'failed'; failure: ScanFailure } {
  const unreadable: ReviewMerge['unreadable'] = [];
  const readable: { ocr: OcrPage; layout: ReceiptLayoutPage; photo: number }[] = [];
  const badIndexes = new Set<number>();
  photos.forEach((p, i) => {
    if (p.read?.kind === 'ok') {
      readable.push({ ocr: p.read.ocr, layout: p.read.layout, photo: i });
    } else {
      badIndexes.add(i);
      unreadable.push({ photo: i + 1, reason: p.read?.failure.kind ?? 'unknown' });
    }
  });
  if (readable.length === 0) {
    const first = photos.find((p) => p.read?.kind === 'bad');
    return {
      kind: 'failed',
      failure: first?.read?.kind === 'bad' ? first.read.failure : { kind: 'not_receipt' },
    };
  }

  if (pieces !== null) return assemblePieces(readable, photos.length, unreadable, currency, pieces);

  const coded = readable.reduce((n, r) => n + r.layout.codedRows, 0);
  if (coded >= SCAN_STITCH_MIN_CODED_ROWS) {
    const pages = photos.map((p) => (p.read?.kind === 'ok' ? p.read.layout : EMPTY_PAGE));
    const made = draftFromLayout(pages, currency);
    if (made === null) return { kind: 'failed', failure: { kind: 'not_receipt' } };
    const { built, warnings, places } = made;
    // A photo that failed is reported by its own line, not twice.
    const messages = built.mergeWarnings
      .filter(
        (w) => !(w.code === 'page_empty' && (w.pages ?? []).every((page) => badIndexes.has(page))),
      )
      .map((w) => w.message);
    return {
      kind: 'done',
      draft: built.draft,
      warnings,
      info: { checkItems: [], checkLines: [], notes: [], suggestServer: false, readerNotes: [] },
      merge: { photos: photos.length, unreadable, messages },
      places,
    };
  }

  // No item codes: the plain reader on the lines of the photos in the order they are listed.
  const joined = { lines: readable.flatMap((r) => r.ocr.lines) };
  const read = draftFromPage(joined, currency, (itemLines) =>
    joinedPlaces(
      readable.map((r) => ({ photo: r.photo, page: r.ocr })),
      itemLines,
      readable.map((r) => r.layout.totalsEnd ?? null),
    ),
  );
  if (read === null) return { kind: 'failed', failure: { kind: 'not_receipt' } };
  return {
    kind: 'done',
    draft: read.draft,
    warnings: read.warnings,
    info: { ...read.info, suggestServer: false },
    places: read.places,
    merge: {
      photos: photos.length,
      unreadable,
      messages: readable.length > 1 ? [t.scan.stitch.joinedNote] : [],
    },
  };
}

/**
 * The draft of the parts of one PDF or one long screenshot (13.6): their lines are one page
 * (`joinPieces`), read once by the layout reader and, with item codes, checked against the
 * printed totals, else by the plain reader. No overlap search, no join note.
 */
function assemblePieces(
  readable: readonly { ocr: OcrPage; photo: number }[],
  count: number,
  unreadable: ReviewMerge['unreadable'],
  currency: string,
  pieces: StitchPieces,
): ({ kind: 'done' } & StitchDraft) | { kind: 'failed'; failure: ScanFailure } {
  const joined = joinPieces(readable);
  const merge: ReviewMerge = { photos: count, unreadable, messages: [], pieces: pieces.review };
  const layout = readReceiptLayout(joined.page, { currency, locale: 'en' }, 0);
  if (layout.codedRows >= SCAN_STITCH_MIN_CODED_ROWS) {
    const made = draftFromLayout([layout], currency, stackReceiptPages);
    if (made !== null) {
      return {
        kind: 'done',
        draft: made.built.draft,
        warnings: made.warnings,
        info: { checkItems: [], checkLines: [], notes: [], suggestServer: false, readerNotes: [] },
        merge: { ...merge, messages: made.built.mergeWarnings.map((w) => w.message) },
        places: placesOnParts(made.places, joined),
      };
    }
  }
  const read = draftFromPage(joined.page, currency);
  if (read === null) return { kind: 'failed', failure: { kind: 'not_receipt' } };
  return {
    kind: 'done',
    draft: read.draft,
    warnings: read.warnings,
    info: { ...read.info, suggestServer: false },
    merge,
    ...(read.places === undefined ? {} : { places: placesOnParts(read.places, joined) }),
  };
}

type ReaderCheck = ScanFailure | 'cancelled' | null;

/** Whether the reader runs here and has its files: `download` when only the files are missing. */
async function readerInstalled(
  signal: AbortSignal,
  deps: StitchDeps,
  online: () => boolean,
): Promise<ReaderCheck | 'download'> {
  const reader = deps.reader ?? deviceReader;
  try {
    if (deps.engine === undefined && (await reader.engine()) === null) {
      return { kind: 'reader_unavailable' };
    }
    if (await (deps.isCached ?? (() => reader.isCached()))()) return null;
  } catch {
    // The reader module did not load (a chunk that failed to download).
    if (signal.aborted) return 'cancelled';
    return { kind: online() ? 'reader_download' : 'reader_offline' };
  }
  return 'download';
}

/** Downloads the reader's files. */
async function downloadReader(
  signal: AbortSignal,
  deps: StitchDeps,
  online: () => boolean,
  onDownload: (share: number) => void,
): Promise<ReaderCheck> {
  const reader = deps.reader ?? deviceReader;
  if (!online()) return { kind: 'reader_offline' };
  onDownload(0);
  try {
    await (deps.download ?? ((o) => reader.download(o)))({ signal, onProgress: onDownload });
  } catch (error) {
    if (signal.aborted) return 'cancelled';
    const offline = !online() && error instanceof ReaderDownloadError;
    return { kind: offline ? 'reader_offline' : 'reader_download' };
  }
  return signal.aborted ? 'cancelled' : null;
}

/**
 * Makes sure the reader of this device can read: it runs here, and its files are on the device
 * (downloaded now when they are not). Null when it can, `cancelled`, or the failure to show. Shared
 * by the single photo scan and the stitch. Never throws.
 */
export async function readerReady(
  signal: AbortSignal,
  deps: StitchDeps,
  onDownload: (share: number) => void,
): Promise<ReaderCheck> {
  const online = deps.online ?? (() => navigator.onLine);
  const installed = await readerInstalled(signal, deps, online);
  if (installed !== 'download') return installed;
  return downloadReader(signal, deps, online, onDownload);
}

type StitchPhoto = StitchInput['photos'][number];

const failedWith = (failure: ScanFailure): StitchOutcome => ({ kind: 'failed', failure });

/** Reads one photo that has no read yet. */
function readOne(input: StitchInput, deps: StitchDeps, photo: StitchPhoto) {
  const { signal, photos } = input;
  const index = photos.indexOf(photo);
  const place = { index: index + 1, count: photos.length };
  return readPhoto(
    {
      file: photo.file,
      currency: input.currency,
      index,
      signal,
      onStage: (stage, share) => input.onStage(stage, share, place),
      // Unread parts of a PDF are its scanned pages.
      ...(input.pieces?.review.kind === 'pdf' ? { flat: true } : {}),
      ...(input.onPrepared === undefined
        ? {}
        : { onPrepared: (p: PreparedPhoto) => input.onPrepared?.(photo.id, p) }),
    },
    deps,
  );
}

/**
 * Reads the photos in `todo` into `reads`, after making sure the reader is ready. Null when the
 * run goes on to assemble, else the outcome that ends it.
 */
async function readTodo(
  input: StitchInput,
  deps: StitchDeps,
  todo: readonly [StitchPhoto, ...StitchPhoto[]],
  reads: Map<string, PhotoRead>,
): Promise<StitchOutcome | null> {
  const { signal, photos } = input;
  const at = { index: photos.indexOf(todo[0]) + 1, count: photos.length };
  const ready = await readerReady(signal, deps, (share) => input.onStage('download', share, at));
  if (ready !== null) return ready === 'cancelled' ? { kind: 'cancelled' } : failedWith(ready);
  for (const photo of todo) {
    if (signal.aborted) return { kind: 'cancelled' };
    const out = await readOne(input, deps, photo);
    if (out.kind === 'cancelled' || signal.aborted) return { kind: 'cancelled' };
    reads.set(photo.id, out);
    input.onRead?.(photo.id, out);
    // A reader that cannot run here ends the run: the next photo would fail the same way.
    if (out.kind === 'bad' && out.failure.kind === 'reader_unavailable') {
      return failedWith(out.failure);
    }
  }
  return null;
}

/**
 * Reads the photos that have no read yet, one at a time, then assembles the draft. Never throws.
 * The caller aborts the signal to cancel. A photo that failed does not stop the others; a reader
 * that cannot be had does.
 */
export async function runStitch(input: StitchInput, deps: StitchDeps = {}): Promise<StitchOutcome> {
  const { signal, photos } = input;
  try {
    const [first, ...rest] = photos.filter((p) => p.read === null);
    const reads = new Map<string, PhotoRead>();
    if (first !== undefined) {
      const ended = await readTodo(input, deps, [first, ...rest], reads);
      if (ended !== null) return ended;
    }
    return assembleStitch(
      photos.map((p) => ({ read: p.read ?? reads.get(p.id) ?? null })),
      input.currency,
      input.pieces ?? null,
    );
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : failedWith({ kind: 'unknown' });
  }
}
