import type { ReceiptLayoutPage } from '@balance/core';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { OCR_MAX_SIDE, SCAN_STITCH_MIN_CODED_ROWS } from '../constants';
import { failureFromImageError, type ScanFailure } from '../failure';
import { draftFromLayout } from '../layout-draft';
import { readPhoto, type ReadPhotoInput } from '../stitch/read-page';
import type { PhotoRead } from '../stitch/photos';
import { readerReady, type StitchDeps } from '../stitch/run';
import { draftFromPage, type DeviceDraft } from './page-draft';

export { type DeviceReviewInfo } from './page-draft';

/** Where an on-device scan is. `download` has a share from 0 to 1, `reading` too. */
export type DeviceStage = 'preparing' | 'download' | 'loading' | 'reading';

export type DeviceOutcome =
  | ({ kind: 'done' } & DeviceDraft)
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

/** One photo; `onPrepared` asks for the picture the reader read, for a viewer. */
type DeviceScanInput = Omit<ReadPhotoInput, 'index' | 'flat'>;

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
  deps: StitchDeps,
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
 * One scan on the device: the existing image pipeline, then the reader of the device on the
 * straightened photo, then the layout of a coded receipt or the plain parser of core. The image
 * goes nowhere: this function makes no request but the first download of the reader files from
 * the app's own origin. When the reader cannot run on this device the outcome says so
 * (`reader_unavailable`): there is no second reader. Never throws.
 */
export async function runOnDevice(
  input: DeviceScanInput,
  deps: StitchDeps = {},
): Promise<DeviceOutcome> {
  const { signal } = input;
  try {
    const prepared = await prepareStep(input, deps);
    if ('kind' in prepared) return prepared;
    if (signal.aborted) return { kind: 'cancelled' };

    const ready = await readerReady(signal, deps, (share) => input.onStage('download', share));
    if (ready !== null) return ready === 'cancelled' ? { kind: 'cancelled' } : failedWith(ready);

    // The photo is already upright and small: it is not prepared twice.
    const out = await readPhoto(
      { ...input, file: prepared.blob, index: 0 },
      { ...deps, prepare: () => Promise.resolve(prepared) },
    );
    if (out.kind === 'cancelled') return { kind: 'cancelled' };
    if (out.kind === 'bad') return failedWith(out.failure);
    return draftOutcome(out, input.currency);
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : failedWith({ kind: 'unknown' });
  }
}
