import {
  digitalGrey,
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
} from '@balance/core';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { canvasPng, releaseCanvas } from '../canvas';
import { failureFromImageError, type ScanFailure } from '../failure';
import { OCR_MAX_SIDE } from '../ocr/constants';
import { deviceReader, type DeviceReader } from '../ocr/device';
import { OcrError, type OcrEngine } from '../ocr/device';
import type { DeviceStage } from '../ocr/run';
import { DIGITAL_READ_WIDTH } from '../pdf/constants';
import type { PhotoRead } from './photos';

/*
 * One photo of a receipt, from a picked file to a page of lines (04 Algorithms 3.10): the existing
 * image pipeline (upright, no metadata), the pixels, `prepareReceiptReadings` of core (the paper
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

/**
 * The failure of a reader error. A reader that does not load or runs out of memory cannot read on
 * this device: `reader_unavailable`, with no second reader.
 */
function failureOfOcr(error: unknown): ScanFailure | 'aborted' {
  const code = error instanceof OcrError ? error.code : 'failed';
  if (code === 'aborted') return 'aborted';
  if (code === 'timeout') return { kind: 'reader_timeout' };
  if (code === 'memory' || code === 'load') return { kind: 'reader_unavailable' };
  return { kind: 'unknown' };
}

type Engine = NonNullable<PageDeps['engine']>;

const CANCELLED: PageOutcome = { kind: 'cancelled' };
const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });

/** The grey picture to read, and how it was made. */
interface Picture {
  picture: GreyImage | null;
  digital: boolean;
  straightened: boolean;
  outline: readonly OutlinePoint[] | null;
  photoSize: { width: number; height: number };
}

/** The pixels of the photo: lossless from the file itself, else through the image pipeline. */
async function decodePhoto(
  input: ReadPhotoInput,
  deps: PageDeps,
  keep: (pixels: DecodedPixels) => void,
): Promise<DecodedPixels | 'cancelled'> {
  // A lossless picture (a screenshot, a strip of one, a PDF picture) is judged on its own
  // pixels: the lossy copy of the image pipeline would blur the exact white the test needs.
  const lossless = await losslessPixels(input.file, deps);
  if (lossless !== null) keep(lossless);
  if (input.signal.aborted) return 'cancelled';
  if (lossless !== null) return lossless;
  const prepared = await (deps.prepare ?? ((f, o) => prepareImage(f, o)))(input.file, {
    maxSide: OCR_MAX_SIDE,
  });
  if (input.signal.aborted) return 'cancelled';
  const decoded = await (deps.decode ?? decodeWithCanvas)(prepared.blob);
  keep(decoded);
  return decoded;
}

/** The grey picture of decoded pixels: digital, flat, or found and straightened paper. */
function greyOf(
  decoded: DecodedPixels,
  input: ReadPhotoInput,
  engine: Engine,
  deps: PageDeps,
): Omit<Picture, 'photoSize'> {
  const { rgba, width, height } = decoded;
  if (looksDigital(rgba, width, height)) {
    // A screenshot or a PDF picture (13.6): no paper to find or straighten, one reading of
    // the plain grey, small print made larger.
    const picture = digitalGrey(rgba, width, height, deps.digitalWidth ?? DIGITAL_READ_WIDTH);
    return { picture, digital: true, straightened: false, outline: null };
  }
  if (input.flat === true) {
    // The light evened out and the contrast stretched, at the size it was rendered.
    const flat = prepareReceiptImage(rgba, width, height, { straighten: false, paperWidth: null });
    return { picture: flat.image, digital: false, straightened: false, outline: null };
  }
  const made = prepareReceiptReadings(rgba, width, height, [engine.reading]);
  const outline =
    input.onPrepared !== undefined && made.edges !== null ? paperOutline(made.edges) : null;
  return {
    picture: made.images[0] ?? null,
    digital: false,
    straightened: made.edges !== null,
    outline,
  };
}

/** Decode the photo and make the grey picture. Every way out lets the pixels go. */
async function pictureOf(
  input: ReadPhotoInput,
  deps: PageDeps,
  engine: Engine,
  yieldToUi: () => Promise<void>,
): Promise<Picture | PageOutcome> {
  let decoded: DecodedPixels | null = null;
  try {
    const got = await decodePhoto(input, deps, (pixels) => {
      decoded = pixels;
    });
    if (got === 'cancelled' || input.signal.aborted) return CANCELLED;
    const photoSize = { width: got.width, height: got.height };
    await yieldToUi();
    const grey = greyOf(got, input, engine, deps);
    // The big pixel buffer is not needed once the grey picture exists.
    got.release();
    decoded = null;
    await yieldToUi();
    return { ...grey, photoSize };
  } catch (error) {
    if (input.signal.aborted) return CANCELLED;
    return bad(error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' });
  } finally {
    (decoded as DecodedPixels | null)?.release();
  }
}

/** Read the encoded picture. */
async function recognize(
  input: ReadPhotoInput,
  engine: Engine,
  image: Blob,
): Promise<OcrPage | PageOutcome> {
  try {
    return await engine.recognize(image, {
      signal: input.signal,
      onLoading: () => input.onStage('loading', null),
      onReading: (share) => input.onStage('reading', share),
    });
  } catch (error) {
    if (input.signal.aborted) return CANCELLED;
    const failure = failureOfOcr(error);
    return failure === 'aborted' ? CANCELLED : bad(failure);
  }
}

/**
 * Reads one photo to a page of lines. Never throws: a photo that cannot be read gives a `bad`
 * read that says why, so the next photo still gets its turn.
 */
export async function readPhoto(input: ReadPhotoInput, deps: PageDeps = {}): Promise<PageOutcome> {
  const yieldToUi = deps.yieldToUi ?? yieldDefault;
  const { signal } = input;
  try {
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return bad({ kind: 'reader_unavailable' });
    input.onStage('preparing', null);
    await yieldToUi();
    const made = await pictureOf(input, deps, engine, yieldToUi);
    if ('kind' in made) return made;
    if (signal.aborted) return CANCELLED;
    if (made.picture === null) return bad({ kind: 'not_image' });
    const size = { width: made.picture.width, height: made.picture.height };
    let image: Blob;
    try {
      image = await (deps.encode ?? encodeWithCanvas)(made.picture);
    } catch {
      return signal.aborted ? CANCELLED : bad({ kind: 'not_image' });
    }
    // The grey picture is let go as soon as it is encoded.
    made.picture = null;
    if (signal.aborted) return CANCELLED;
    input.onPrepared?.({
      index: input.index,
      image,
      ...size,
      steps: made.digital ? DIGITAL_STEPS : preparationSteps(engine.reading, made.straightened),
      outline: made.outline,
      photoWidth: made.photoSize.width,
      photoHeight: made.photoSize.height,
      engine: engine.id,
    });
    const page = await recognize(input, engine, image);
    if ('kind' in page) return page;
    if (page.lines.length === 0) return bad({ kind: 'reader_no_text' });
    await yieldToUi();
    // The size of the picture read makes each line's box a normalised position (13.5).
    const sized: OcrPage = { ...page, ...size };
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
 * The picture the reader would read of a photo, made before any reading, for the viewer
 * (02 Architecture 13.5): the same image pipeline and the same preparation
 * as `readPhoto`. Null when the photo cannot be prepared or the device has no reader. In memory only; no request.
 */
export async function previewPhoto(file: Blob, deps: PageDeps = {}): Promise<PreparedPhoto | null> {
  let decoded: DecodedPixels | null = null;
  try {
    // No reader on this device: there is no picture it would read.
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return null;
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
        engine: engine.id,
      };
    }
    const view = prepareReceiptView(decoded.rgba, decoded.width, decoded.height, engine.reading);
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
      engine: engine.id,
    };
  } catch {
    return null;
  } finally {
    decoded?.release();
  }
}
