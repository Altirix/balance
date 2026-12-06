import {
  digitalGrey,
  fuseReadings,
  looksDigital,
  paperOutline,
  preparationSteps,
  prepareReceiptImage,
  prepareReceiptReadings,
  prepareReceiptView,
  readReceiptLayout,
  type GreyImage,
  type OcrPage,
  type OutlinePoint,
  type ReceiptLayoutPage,
} from '@balance/core';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { canvasPng, releaseCanvas } from '../canvas';
import { failureFromImageError, type ScanFailure } from '../failure';
import { OCR_MAX_SIDE } from '../ocr/constants';
import { deviceEngine } from '../ocr/device';
import { OcrError, type OcrEngine, type OcrEngineKind } from '../ocr/engine';
import type { DeviceStage } from '../ocr/run';
import { DIGITAL_READ_WIDTH } from '../pdf/constants';
import { deviceReadingCount, readingsFor } from '../readings';
import type { PhotoRead } from './photos';

/*
 * One photo of a receipt, from a picked file to a page of lines (04 Algorithms 3.10): the existing
 * image pipeline (upright, no metadata), the pixels, `prepareReceiptReadings` of core (the paper
 * made straight, pen strokes removed, one picture for each reading: one grey picture for
 * PaddleOCR, up to three thresholded ones for Tesseract), the reader for each picture,
 * the layout reader for each text, then `fuseReadings`, which lets the readings vote. Each big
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
  /**
   * How many readings to make of the photo with Tesseract. Default: the rule of
   * `deviceReadingCount`. PaddleOCR reads each photo once (`readingsFor`).
   */
  readings?: number;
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
  /** The engine that read it, or `pdf-text` for a PDF page read from its own text. */
  engine: OcrEngineKind | 'pdf-text';
}

/** The steps of a digital picture, as the viewer names them. */
export const DIGITAL_STEPS: readonly string[] = ['digital', 'grey', 'scaled'];

/** A read, or the news that the member cancelled. */
export type PageOutcome = PhotoRead | { kind: 'cancelled' };

const yieldDefault = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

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

function failureOfOcr(error: unknown): ScanFailure | 'aborted' {
  const code = error instanceof OcrError ? error.code : 'failed';
  if (code === 'aborted') return 'aborted';
  if (code === 'timeout') return { kind: 'reader_timeout' };
  if (code === 'memory') return { kind: 'reader_memory' };
  if (code === 'load') return { kind: 'reader_download' };
  return { kind: 'unknown' };
}

/** Share of the whole photo when reading `k` (0-based) of `n` is at `share`. */
function overall(k: number, n: number, share: number | null): number | null {
  return share === null ? null : (k + share) / n;
}

/**
 * Reads one photo to a page of lines. Never throws: a photo that cannot be read gives a `bad`
 * read that says why, so the next photo still gets its turn. The first reading decides: if it
 * fails, the photo fails. A later reading that fails is left out and the others still vote.
 * `ocr` of the result is the text of the first reading.
 */
export async function readPhoto(input: ReadPhotoInput, deps: PageDeps = {}): Promise<PageOutcome> {
  const engine = deps.engine ?? deviceEngine;
  const yieldToUi = deps.yieldToUi ?? yieldDefault;
  const { signal } = input;
  const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });
  try {
    input.onStage('preparing', null);
    await yieldToUi();
    let pictures: (GreyImage | null)[];
    let decoded: DecodedPixels | null = null;
    const kind: OcrEngineKind = engine.kind ?? 'tesseract';
    const readings = readingsFor(kind, deps.readings ?? deviceReadingCount());
    let outline: readonly OutlinePoint[] | null = null;
    let straightened = false;
    let digital = false;
    let photoSize = { width: 0, height: 0 };
    try {
      // A lossless picture (a screenshot, a strip of one, a PDF picture) is judged on its own
      // pixels: the lossy copy of the image pipeline would blur the exact white the test needs.
      decoded = await losslessPixels(input.file, deps);
      if (signal.aborted) return { kind: 'cancelled' };
      if (decoded === null) {
        const prepared = await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(input.file, {
          maxSide: OCR_MAX_SIDE,
        });
        if (signal.aborted) return { kind: 'cancelled' };
        decoded = await (deps.decode ?? decodeWithCanvas)(prepared.blob);
      }
      if (signal.aborted) return { kind: 'cancelled' };
      photoSize = { width: decoded.width, height: decoded.height };
      await yieldToUi();
      if (looksDigital(decoded.rgba, decoded.width, decoded.height)) {
        // A screenshot or a PDF picture (13.6): no paper to find or straighten, one reading of
        // the plain grey, small print made larger.
        pictures = [
          digitalGrey(
            decoded.rgba,
            decoded.width,
            decoded.height,
            deps.digitalWidth ?? DIGITAL_READ_WIDTH,
          ),
        ];
        digital = true;
      } else if (input.flat === true) {
        // The light evened out and the contrast stretched, at the size it was rendered.
        const flat = prepareReceiptImage(decoded.rgba, decoded.width, decoded.height, {
          straighten: false,
          paperWidth: null,
        });
        pictures = [flat.image];
      } else {
        const made = prepareReceiptReadings(decoded.rgba, decoded.width, decoded.height, readings);
        pictures = [...made.images];
        straightened = made.edges !== null;
        if (input.onPrepared !== undefined && made.edges !== null) {
          outline = paperOutline(made.edges);
        }
      }
      // The big pixel buffer is not needed once the grey pictures exist.
      decoded.release();
      decoded = null;
      await yieldToUi();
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

    const total = pictures.length;
    const pages: ReceiptLayoutPage[] = [];
    let first: OcrPage | null = null;
    for (let k = 0; k < total; k += 1) {
      const picture = pictures[k] as GreyImage;
      // Each picture is let go as soon as it is encoded.
      pictures[k] = null;
      let image: Blob;
      try {
        image = await (deps.encode ?? encodeWithCanvas)(picture);
      } catch {
        if (signal.aborted) return { kind: 'cancelled' };
        if (k === 0) return bad({ kind: 'not_image' });
        break;
      }
      if (signal.aborted) return { kind: 'cancelled' };
      if (k === 0 && input.onPrepared !== undefined) {
        input.onPrepared({
          index: input.index,
          image,
          width: picture.width,
          height: picture.height,
          steps: digital ? DIGITAL_STEPS : preparationSteps(readings[0] ?? {}, straightened),
          outline,
          photoWidth: photoSize.width,
          photoHeight: photoSize.height,
          engine: kind,
        });
      }
      let page: OcrPage;
      try {
        page = await engine.recognize(image, {
          signal,
          onLoading: () => input.onStage('loading', null),
          onReading: (share) => input.onStage('reading', overall(k, total, share)),
        });
      } catch (error) {
        if (signal.aborted) return { kind: 'cancelled' };
        const failure = failureOfOcr(error);
        if (failure === 'aborted') return { kind: 'cancelled' };
        if (k === 0) return bad(failure);
        break;
      }
      if (page.lines.length === 0) {
        if (k === 0) return bad({ kind: 'reader_no_text' });
        continue;
      }
      await yieldToUi();
      // The size of the picture read makes each line's box a normalised position (13.5).
      const sized: OcrPage = { ...page, width: picture.width, height: picture.height };
      first ??= sized;
      pages.push(readReceiptLayout(sized, { currency: input.currency, locale: 'en' }, input.index));
    }
    if (first === null) return bad({ kind: 'reader_no_text' });
    return { kind: 'ok', ocr: first, layout: fuseReadings(pages) };
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : bad({ kind: 'unknown' });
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
 * The picture the reader would read of a photo, made before any reading, for the viewer
 * (02 Architecture 13.5): the same image pipeline and the same preparation of the first reading
 * as `readPhoto`. Null when the photo cannot be prepared. In memory only; no request.
 */
export async function previewPhoto(file: Blob, deps: PageDeps = {}): Promise<PreparedPhoto | null> {
  const engine = deps.engine ?? deviceEngine;
  const kind: OcrEngineKind = engine.kind ?? 'tesseract';
  const [reading] = readingsFor(kind, 1);
  let decoded: DecodedPixels | null = null;
  try {
    decoded = await losslessPixels(file, deps);
    if (decoded === null) {
      const prepared = await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(file, {
        maxSide: OCR_MAX_SIDE,
      });
      decoded = await (deps.decode ?? decodeWithCanvas)(prepared.blob);
    }
    if (looksDigital(decoded.rgba, decoded.width, decoded.height)) {
      const grey = digitalGrey(decoded.rgba, decoded.width, decoded.height, DIGITAL_READ_WIDTH);
      const size = { width: decoded.width, height: decoded.height };
      decoded.release();
      decoded = null;
      return {
        index: 0,
        image: await (deps.encode ?? encodeWithCanvas)(grey),
        width: grey.width,
        height: grey.height,
        steps: DIGITAL_STEPS,
        outline: null,
        photoWidth: size.width,
        photoHeight: size.height,
        engine: kind,
      };
    }
    const view = prepareReceiptView(decoded.rgba, decoded.width, decoded.height, reading);
    const size = { width: decoded.width, height: decoded.height };
    decoded.release();
    decoded = null;
    const image = await (deps.encode ?? encodeWithCanvas)(view.image);
    return {
      index: 0,
      image,
      width: view.image.width,
      height: view.image.height,
      steps: view.steps,
      outline: view.outline,
      photoWidth: size.width,
      photoHeight: size.height,
      engine: kind,
    };
  } catch {
    return null;
  } finally {
    decoded?.release();
  }
}
