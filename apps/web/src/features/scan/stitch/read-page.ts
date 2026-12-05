import { prepareReceiptImage, readReceiptLayout, type GreyImage } from '@balance/core';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { failureFromImageError, type ScanFailure } from '../failure';
import { SCAN_STITCH_PAPER_WIDTH } from '../constants';
import { OCR_MAX_SIDE } from '../ocr/constants';
import { deviceEngine, OcrError, type OcrEngine } from '../ocr/engine';
import type { DeviceStage } from '../ocr/run';
import type { PhotoRead } from './photos';

/*
 * One photo of a stitched receipt, from a picked file to text lines (04 Algorithms 3.10):
 * the existing image pipeline (upright, no metadata), the pixels, `prepareReceiptImage` (crop to
 * the paper, flatten the light, scale), the reader, then the layout reader of core. Each big
 * buffer is let go as soon as the next step has it, so a phone holds one photo at a time. The
 * picture goes nowhere: this file makes no request.
 */

/** Decoded pixels of a photo, and the way to let them go. */
export interface DecodedPixels {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
  /** Frees the bitmap and the canvas behind the pixels. Called once, in every outcome. */
  release: () => void;
}

/** Seams. Production defaults use the canvas of the page. */
export interface PageDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  decode?: (image: Blob) => Promise<DecodedPixels>;
  encode?: (grey: GreyImage) => Promise<Blob>;
  engine?: OcrEngine;
  /** Lets the page paint between two heavy steps. */
  yieldToUi?: () => Promise<void>;
}

export interface ReadPhotoInput {
  file: Blob;
  currency: string;
  /** 0-based place of the photo in the list: it goes into the lines it reads. */
  index: number;
  signal: AbortSignal;
  onStage: (stage: DeviceStage, share: number | null) => void;
}

/** A read, or the news that the member cancelled. */
export type PageOutcome = PhotoRead | { kind: 'cancelled' };

const yieldDefault = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function decodeWithCanvas(image: Blob): Promise<DecodedPixels> {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  const release = () => {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  };
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { rgba: pixels.data, width: pixels.width, height: pixels.height, release };
  } catch (error) {
    release();
    throw error;
  }
}

async function encodeWithCanvas(grey: GreyImage): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = grey.width;
  canvas.height = grey.height;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('no canvas');
    const pixels = ctx.createImageData(grey.width, grey.height);
    for (let i = 0; i < grey.data.length; i += 1) {
      const v = grey.data[i] ?? 0;
      const o = i * 4;
      pixels.data[o] = v;
      pixels.data[o + 1] = v;
      pixels.data[o + 2] = v;
      pixels.data[o + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob === null) throw new Error('no png');
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function failureOfOcr(error: unknown): ScanFailure | 'aborted' {
  const code = error instanceof OcrError ? error.code : 'failed';
  if (code === 'aborted') return 'aborted';
  if (code === 'timeout') return { kind: 'reader_timeout' };
  if (code === 'memory') return { kind: 'reader_memory' };
  if (code === 'load') return { kind: 'reader_download' };
  return { kind: 'unknown' };
}

/**
 * Reads one photo to text lines. Never throws: a photo that cannot be read gives a `bad` read
 * that says why, so the next photo still gets its turn.
 */
export async function readPhoto(input: ReadPhotoInput, deps: PageDeps = {}): Promise<PageOutcome> {
  const engine = deps.engine ?? deviceEngine;
  const yieldToUi = deps.yieldToUi ?? yieldDefault;
  const { signal } = input;
  const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });
  try {
    input.onStage('preparing', null);
    await yieldToUi();
    let image: Blob;
    let decoded: DecodedPixels | null = null;
    try {
      const prepared = await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(input.file, {
        maxSide: OCR_MAX_SIDE,
      });
      if (signal.aborted) return { kind: 'cancelled' };
      decoded = await (deps.decode ?? decodeWithCanvas)(prepared.blob);
      if (signal.aborted) return { kind: 'cancelled' };
      await yieldToUi();
      const { image: grey } = prepareReceiptImage(decoded.rgba, decoded.width, decoded.height, {
        paperWidth: SCAN_STITCH_PAPER_WIDTH,
      });
      // The big pixel buffer is not needed once the grey picture exists.
      decoded.release();
      decoded = null;
      await yieldToUi();
      image = await (deps.encode ?? encodeWithCanvas)(grey);
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      return bad(
        error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' },
      );
    } finally {
      // Every way out lets the pixels go: a result, a failure, or a cancel.
      decoded?.release();
    }
    if (signal.aborted) return { kind: 'cancelled' };

    let page;
    try {
      page = await engine.recognize(image, {
        signal,
        onLoading: () => input.onStage('loading', null),
        onReading: (share) => input.onStage('reading', share),
      });
    } catch (error) {
      if (signal.aborted) return { kind: 'cancelled' };
      const failure = failureOfOcr(error);
      return failure === 'aborted' ? { kind: 'cancelled' } : bad(failure);
    }
    if (page.lines.length === 0) return bad({ kind: 'reader_no_text' });
    await yieldToUi();
    const layout = readReceiptLayout(page, { currency: input.currency, locale: 'en' }, input.index);
    return { kind: 'ok', ocr: page, layout };
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : bad({ kind: 'unknown' });
  }
}
