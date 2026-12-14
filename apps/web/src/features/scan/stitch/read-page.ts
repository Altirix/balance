import {
  digitalGrey,
  looksDigital,
  preparationSteps,
  prepareReceiptImage,
  prepareReceiptView,
  readReceiptLayout,
  type GreyImage,
  type OcrPage,
  type OutlinePoint,
} from '@balance/core';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { canvasPng, releaseCanvas } from '../canvas';
import { failureFromImageError, type ScanFailure } from '../failure';
import { OCR_MAX_SIDE } from '../constants';
import { deviceReader, OcrError, type DeviceReader, type OcrEngine } from '../ocr/device';
import type { DeviceStage } from '../ocr/run';
import { DIGITAL_READ_WIDTH } from '../pdf/constants';
import type { PhotoRead } from './photos';

/*
 * One photo of a receipt, from a picked file to a page of lines: the existing image pipeline
 * (upright, no metadata), the pixels, `prepareReceiptView` of core (the paper
 * made straight, then the preparation the reader declares in `OcrEngine.reading`), the reader,
 * and the layout reader of its page. Each big buffer is let go as soon as the next step has it, so
 * a phone holds one photo at a time. The picture goes nowhere: this file makes no request.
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
  /** The device reader. Default `deviceReader`, the reader of the page. */
  reader?: DeviceReader;
  /** The engine. Default: the engine of the device reader. */
  engine?: OcrEngine;
  /** Lets the page paint between two heavy steps. */
  yieldToUi?: () => Promise<void>;
  /** Width a digital picture is read at. Default `DIGITAL_READ_WIDTH`; the eval package tries others. */
  digitalWidth?: number;
}

export interface ReadPhotoInput {
  file: Blob;
  currency: string;
  /** 0-based place of the photo in the list: it goes into the lines it reads. */
  index: number;
  signal: AbortSignal;
  onStage: (stage: DeviceStage, share: number | null) => void;
  /** Asks for the prepared picture of the photo (see `PreparedPhoto`). Absent: none is kept. */
  onPrepared?: (prepared: PreparedPhoto) => void;
  /**
   * A page of a scanned PDF (13.6): already flat, so no paper edges are looked for. On a scan
   * that the paper fills, grain and the page border can pass for edges and turn the picture.
   */
  flat?: boolean;
}

/**
 * The picture that the reader read for a photo, for a viewer (only made when asked for): the
 * same PNG the engine got, after the paper was straightened and the preparation of the engine.
 * In memory only: the caller lets it go by dropping it. Never stored.
 */
export interface PreparedPhoto {
  /** 0-based place of the photo in the list. */
  index: number;
  /** The picture as the engine got it (grey PNG). */
  image: Blob;
  width: number;
  height: number;
  /** The preparation steps, as `preparationSteps` of core names them. */
  steps: readonly string[];
  /** Where the paper was found on the upright photo, or null when it was not. */
  outline: readonly OutlinePoint[] | null;
  /** Size of the upright photo that `outline` is in (pixels). */
  photoWidth: number;
  photoHeight: number;
  /** Id of the reader that read it, or `pdf-text` for a PDF page read from its own text. */
  engine: string;
}

/** The steps of a digital picture, as the viewer names them. */
const DIGITAL_STEPS: readonly string[] = ['digital', 'grey', 'scaled'];

/** A read, or the news that the member cancelled. */
export type PageOutcome = PhotoRead | { kind: 'cancelled' };

/** Decoded RGBA pixels of a picture file, through a canvas of the page. */
export async function decodeWithCanvas(image: Blob): Promise<DecodedPixels> {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  const release = () => {
    bitmap.close();
    releaseCanvas(canvas);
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
    return await canvasPng(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}

const CANCELLED: PageOutcome = { kind: 'cancelled' };
const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });

/** The pixels of the photo: lossless from the file itself, else through the image pipeline. */
async function decodePhoto(file: Blob, deps: PageDeps): Promise<DecodedPixels> {
  // A lossless picture (a screenshot, a strip of one, a PDF picture) is judged on its own
  // pixels: the lossy copy of the image pipeline would blur the exact white the test needs.
  const lossless = await losslessPixels(file, deps);
  if (lossless !== null) return lossless;
  const prepared = await (deps.prepare ?? prepareImage)(file, { maxSide: OCR_MAX_SIDE });
  return (deps.decode ?? decodeWithCanvas)(prepared.blob);
}

/** The grey picture the engine reads: digital, flat, or found and straightened paper. */
function viewOf(
  decoded: DecodedPixels,
  engine: OcrEngine,
  deps: PageDeps,
  flat: boolean,
): { image: GreyImage; steps: readonly string[]; outline: readonly OutlinePoint[] | null } {
  const { rgba, width, height } = decoded;
  if (looksDigital(rgba, width, height)) {
    // A screenshot or a PDF picture (13.6): no paper to find or straighten, one reading of
    // the plain grey, small print made larger.
    const image = digitalGrey(rgba, width, height, deps.digitalWidth ?? DIGITAL_READ_WIDTH);
    return { image, steps: DIGITAL_STEPS, outline: null };
  }
  if (flat) {
    // The light evened out and the contrast stretched, at the size it was rendered.
    const { image } = prepareReceiptImage(rgba, width, height, {
      straighten: false,
      paperWidth: null,
    });
    return { image, steps: preparationSteps(engine.reading, false), outline: null };
  }
  return prepareReceiptView(rgba, width, height, engine.reading);
}

/**
 * Decodes the photo, prepares it for the engine and encodes it: the picture the engine gets.
 * Each big buffer is let go as soon as the next step has it, in every outcome. Null when the
 * signal aborts; throws when the photo cannot be decoded or encoded.
 */
async function preparePhoto(
  file: Blob,
  engine: OcrEngine,
  deps: PageDeps,
  how: { flat: boolean; signal?: AbortSignal; yieldToUi?: () => Promise<void> },
): Promise<Omit<PreparedPhoto, 'index'> | null> {
  let decoded: DecodedPixels | null = null;
  try {
    decoded = await decodePhoto(file, deps);
    if (how.signal?.aborted === true) return null;
    const photo = { photoWidth: decoded.width, photoHeight: decoded.height };
    await how.yieldToUi?.();
    const view = viewOf(decoded, engine, deps, how.flat);
    decoded.release();
    decoded = null;
    await how.yieldToUi?.();
    const image = await (deps.encode ?? encodeWithCanvas)(view.image);
    const { width, height } = view.image;
    const { steps, outline } = view;
    return { image, width, height, steps, outline, ...photo, engine: engine.id };
  } finally {
    decoded?.release();
  }
}

/**
 * Reads the encoded picture. A reader that does not load or runs out of memory cannot read on this
 * device: `reader_unavailable`, with no second reader.
 */
async function recognize(
  input: ReadPhotoInput,
  engine: OcrEngine,
  image: Blob,
): Promise<OcrPage | PageOutcome> {
  try {
    return await engine.recognize(image, {
      signal: input.signal,
      onLoading: () => input.onStage('loading', null),
      onReading: (share) => input.onStage('reading', share),
    });
  } catch (error) {
    const code = error instanceof OcrError ? error.code : 'failed';
    if (input.signal.aborted || code === 'aborted') return CANCELLED;
    if (code === 'timeout') return bad({ kind: 'reader_timeout' });
    return bad({ kind: code === 'memory' || code === 'load' ? 'reader_unavailable' : 'unknown' });
  }
}

/**
 * Reads one photo to a page of lines. Never throws: a photo that cannot be read gives a `bad`
 * read that says why, so the next photo still gets its turn.
 */
export async function readPhoto(input: ReadPhotoInput, deps: PageDeps = {}): Promise<PageOutcome> {
  const yieldToUi =
    deps.yieldToUi ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const { signal } = input;
  try {
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return bad({ kind: 'reader_unavailable' });
    input.onStage('preparing', null);
    await yieldToUi();
    let prepared: Omit<PreparedPhoto, 'index'> | null;
    try {
      prepared = await preparePhoto(input.file, engine, deps, {
        flat: input.flat === true,
        signal,
        yieldToUi,
      });
    } catch (error) {
      if (signal.aborted) return CANCELLED;
      return bad(
        error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' },
      );
    }
    if (prepared === null || signal.aborted) return CANCELLED;
    input.onPrepared?.({ index: input.index, ...prepared });
    const page = await recognize(input, engine, prepared.image);
    if ('kind' in page) return page;
    if (page.lines.length === 0) return bad({ kind: 'reader_no_text' });
    await yieldToUi();
    // The size of the picture read makes each line's box a normalised position (13.5).
    const sized: OcrPage = { ...page, width: prepared.width, height: prepared.height };
    return {
      kind: 'ok',
      ocr: sized,
      layout: readReceiptLayout(sized, { currency: input.currency, locale: 'en' }, input.index),
    };
  } catch {
    return signal.aborted ? CANCELLED : bad({ kind: 'unknown' });
  }
}

/** Most pixels of a lossless picture read from its own bytes (a tall screenshot is cut first). */
const LOSSLESS_MAX_PIXELS = OCR_MAX_SIDE * OCR_MAX_SIDE;

/**
 * The pixels of a PNG that looks born digital, decoded from the file itself; null for any other
 * file, which then takes the image pipeline. Fails safe: an error or a photo gives null.
 */
async function losslessPixels(file: Blob, deps: PageDeps): Promise<DecodedPixels | null> {
  if (file.type !== 'image/png') return null;
  let pixels: DecodedPixels | null = null;
  try {
    pixels = await (deps.decode ?? decodeWithCanvas)(file);
    if (
      pixels.width * pixels.height <= LOSSLESS_MAX_PIXELS &&
      Math.max(pixels.width, pixels.height) <= OCR_MAX_SIDE * 2 &&
      looksDigital(pixels.rgba, pixels.width, pixels.height)
    ) {
      const kept = pixels;
      pixels = null;
      return kept;
    }
    return null;
  } catch {
    return null;
  } finally {
    pixels?.release();
  }
}

/**
 * The picture the reader would read of a photo, made before any reading, for the viewer: the same
 * image pipeline and the same preparation as `readPhoto`. Null when the photo cannot be prepared
 * or the device has no reader. In memory only; no request.
 */
export async function previewPhoto(file: Blob, deps: PageDeps = {}): Promise<PreparedPhoto | null> {
  try {
    // No reader on this device: there is no picture it would read.
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return null;
    const prepared = await preparePhoto(file, engine, deps, { flat: false });
    return prepared === null ? null : { index: 0, ...prepared };
  } catch {
    return null;
  }
}
