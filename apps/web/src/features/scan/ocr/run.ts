import type { ReceiptLayoutPage } from '@balance/core';
import type { ScanDraft, ScanWarning } from '@balance/schema';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { SCAN_STITCH_MIN_CODED_ROWS } from '../constants';
import { failureFromImageError, type ScanFailure } from '../failure';
import { draftFromLayout } from '../layout-draft';
import { readPhoto, type PageDeps, type PreparedPhoto } from '../stitch/read-page';
import type { PhotoRead } from '../stitch/photos';
import { readerReady, type StitchDeps } from '../stitch/run';
import { OCR_MAX_SIDE } from './constants';
import type { ScanPlaces } from '../places';
import { draftFromPage, type DeviceDraft, type DeviceReviewInfo } from './page-draft';

export { type DeviceReviewInfo } from './page-draft';

/** Where an on-device scan is. `download` has a share from 0 to 1, `reading` too. */
export type DeviceStage = 'preparing' | 'download' | 'loading' | 'reading';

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

export interface DeviceScanDeps
  extends
    Pick<PageDeps, 'decode' | 'encode' | 'yieldToUi' | 'engine' | 'reader'>,
    Pick<StitchDeps, 'isCached' | 'download' | 'online'> {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
}

/**
 * One photo through the page reader of the stitch (straight paper, then the preparation of the
 * reader). The photo is already upright and small.
 */
async function readPrepared(
  input: DeviceScanInput,
  prepared: PreparedImage,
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
      ...(deps.engine === undefined ? {} : { engine: deps.engine }),
      ...(deps.reader === undefined ? {} : { reader: deps.reader }),
      // The photo is already upright and small: it is not prepared twice.
      prepare: () => Promise.resolve(prepared),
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

const failedWith = (failure: ScanFailure): DeviceOutcome => ({ kind: 'failed', failure });

/** Prepares the photo: the prepared image, or the outcome that ends the scan. */
async function prepareStep(
  input: DeviceScanInput,
  deps: DeviceScanDeps,
): Promise<PreparedImage | DeviceOutcome> {
  input.onStage('preparing', null);
  try {
    return await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(input.file, {
      maxSide: OCR_MAX_SIDE,
    });
  } catch (error) {
    if (input.signal.aborted) return { kind: 'cancelled' };
    return failedWith(
      error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' },
    );
  }
}

/** The draft from a read: the coded layout when it has enough rows, else the plain parser. */
function draftOutcome(out: Extract<PhotoRead, { kind: 'ok' }>, currency: string): DeviceOutcome {
  if (out.layout.codedRows >= SCAN_STITCH_MIN_CODED_ROWS) {
    const made = codedDraft(out.layout, currency);
    if (made !== null) return { kind: 'done', ...made };
  }
  const plain = draftFromPage(out.ocr, currency);
  if (plain === null) return failedWith({ kind: 'not_receipt' });
  return { kind: 'done', ...plain };
}

/**
 * One scan on the device (D33): the existing image pipeline, then the reader of the device on the
 * straightened photo, then the layout of a coded receipt or the plain parser of core. The image
 * goes nowhere: this function makes no request but the first download of the reader files from
 * the app's own origin. When the reader cannot run on this device the outcome says so
 * (`reader_unavailable`): there is no second reader. Never throws.
 */
export async function runOnDevice(
  input: DeviceScanInput,
  deps: DeviceScanDeps = {},
): Promise<DeviceOutcome> {
  const { signal } = input;
  try {
    const prepared = await prepareStep(input, deps);
    if ('kind' in prepared) return prepared;
    if (signal.aborted) return { kind: 'cancelled' };

    const ready = await readerReady(signal, deps, (share) => input.onStage('download', share));
    if (ready !== null) return ready === 'cancelled' ? { kind: 'cancelled' } : failedWith(ready);

    const out = await readPrepared(input, prepared, deps);
    if (out.kind === 'cancelled') return { kind: 'cancelled' };
    if (out.kind === 'bad') return failedWith(out.failure);
    return draftOutcome(out, input.currency);
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : failedWith({ kind: 'unknown' });
  }
}
