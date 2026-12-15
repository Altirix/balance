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
} from '@balance/receipt-reader';
import { ImageError, prepareImage, type PreparedImage } from '../../attachments/image';
import { canvasPng, releaseCanvas } from '../canvas';
import { failureFromImageError, OcrError, type ScanFailure } from '../failure';
import { OCR_MAX_SIDE } from '../constants';
import { deviceReader, type DeviceReader, type OcrEngine } from '../ocr/device';
import { DIGITAL_READ_WIDTH } from '../pdf/constants';
import type { PhotoRead } from './photos';

/*
 * One photo of a receipt, from a picked file to a page of lines: the image pipeline (upright, no
 * metadata), the pixels, `prepareReceiptView` of core (the paper made straight, then the
 * preparation the reader declares in `OcrEngine.reading`), the reader, and the layout reader of
 * its page. Each big buffer is let go as soon as the next step has it, so a phone holds one photo
 * at a time. The picture goes nowhere: this file makes no request.
 */

/** Where an on-device reading is. `download` and `reading` have a share from 0 to 1. */
export type DeviceStage = 'preparing' | 'download' | 'loading' | 'reading';

/** Decoded pixels of a photo, and the way to let them go (called once, in every outcome). */
export interface DecodedPixels {
  rgba: ArrayLike<number>;
  width: number;
  height: number;
  release: () => void;
}

/** Seams. Production defaults use the canvas of the page. */
export interface PageDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  decode?: (image: Blob) => Promise<DecodedPixels>;
  encode?: (grey: GreyImage) => Promise<Blob>;
  /** The device reader. Default `deviceReader`. */
  reader?: DeviceReader;
  /** The engine. Default: the engine of the device reader. */
  engine?: OcrEngine;
  /** Lets the page paint between two heavy steps. */
  yieldToUi?: () => Promise<void>;
  /** Width a digital picture is read at. Default `DIGITAL_READ_WIDTH`; the eval tries others. */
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
   * A page of a scanned PDF: already flat, so no paper edges are looked for. On a scan that the
   * paper fills, grain and the page border can pass for edges and turn the picture.
   */
  flat?: boolean;
  /** Called after the picture is prepared and before it is read: the reader files are ready. */
  ready?: () => Promise<ScanFailure | 'cancelled' | null>;
}

/**
 * The picture that the reader read for a photo, for a viewer: the PNG the engine got, after the
 * paper was straightened and the preparation of the engine. In memory only, never stored.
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

/**
 * A read, a cancel, or `stopped`: the reader cannot read on this device now, so the next photo
 * would fail the same way and the run ends.
 */
export type PageOutcome =
  PhotoRead | { kind: 'cancelled' } | { kind: 'stopped'; failure: ScanFailure };

/** The steps of a digital picture, as the viewer names them. */
const DIGITAL_STEPS: readonly string[] = ['digital', 'grey', 'scaled'];

/** Most pixels of a lossless picture read from its own bytes (a tall screenshot is cut first). */
const LOSSLESS_MAX_PIXELS = OCR_MAX_SIDE * OCR_MAX_SIDE;

const CANCELLED: PageOutcome = { kind: 'cancelled' };
const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });

/** What an engine error means for the photo. */
const ENGINE_FAILURES = {
  timeout: bad({ kind: 'reader_timeout' }),
  memory: { kind: 'stopped', failure: { kind: 'reader_unavailable' } },
  load: { kind: 'stopped', failure: { kind: 'reader_unavailable' } },
  failed: bad({ kind: 'unknown' }),
  aborted: CANCELLED,
} as const satisfies Record<OcrError['code'], PageOutcome>;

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
      const value = grey.data[i] ?? 0;
      pixels.data[i * 4] = value;
      pixels.data[i * 4 + 1] = value;
      pixels.data[i * 4 + 2] = value;
      pixels.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return await canvasPng(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * The pixels of a PNG that looks born digital, decoded from the file itself: the lossy copy of
 * the image pipeline would blur the exact white the digital test needs. Null for any other file,
 * which then takes the image pipeline. Fails safe: an error or a photo gives null.
 */
async function losslessPixels(file: Blob, deps: PageDeps): Promise<DecodedPixels | null> {
  if (file.type !== 'image/png') return null;
  let pixels: DecodedPixels | null = null;
  try {
    pixels = await (deps.decode ?? decodeWithCanvas)(file);
    const { rgba, width, height } = pixels;
    const fits =
      width * height <= LOSSLESS_MAX_PIXELS && Math.max(width, height) <= OCR_MAX_SIDE * 2;
    if (!fits || !looksDigital(rgba, width, height)) return null;
    const kept = pixels;
    pixels = null;
    return kept;
  } catch {
    return null;
  } finally {
    pixels?.release();
  }
}

/** The pixels of the photo: lossless from the file itself, else through the image pipeline. */
async function decodePhoto(file: Blob, deps: PageDeps): Promise<DecodedPixels> {
  const lossless = await losslessPixels(file, deps);
  if (lossless !== null) return lossless;
  const prepared = await (deps.prepare ?? prepareImage)(file, { maxSide: OCR_MAX_SIDE });
  return (deps.decode ?? decodeWithCanvas)(prepared.blob);
}

/** The grey picture the engine reads: digital, flat, or found and straightened paper. */
function viewOf(
  { rgba, width, height }: DecodedPixels,
  engine: OcrEngine,
  deps: PageDeps,
  flat: boolean,
): { image: GreyImage; steps: readonly string[]; outline: readonly OutlinePoint[] | null } {
  if (looksDigital(rgba, width, height)) {
    // A screenshot or a PDF picture: no paper to straighten, small print made larger.
    const image = digitalGrey(rgba, width, height, deps.digitalWidth ?? DIGITAL_READ_WIDTH);
    return { image, steps: DIGITAL_STEPS, outline: null };
  }
  if (flat) {
    // The light evened out and the contrast stretched, at the size it was rendered.
    const options = { straighten: false, paperWidth: null };
    const { image } = prepareReceiptImage(rgba, width, height, options);
    return { image, steps: preparationSteps(engine.reading, false), outline: null };
  }
  return prepareReceiptView(rgba, width, height, engine.reading);
}

/**
 * Decodes the photo, prepares it for the engine and encodes it: the picture the engine gets.
 * Null when the signal aborts; throws when the photo cannot be decoded or encoded.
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
    return {
      image,
      width,
      height,
      steps: view.steps,
      outline: view.outline,
      ...photo,
      engine: engine.id,
    };
  } finally {
    decoded?.release();
  }
}

/** Reads the encoded picture into lines, or the outcome an engine error gives. */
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
    if (input.signal.aborted) return CANCELLED;
    return ENGINE_FAILURES[error instanceof OcrError ? error.code : 'failed'];
  }
}

/**
 * Reads one photo to a page of lines. Never throws: a photo that cannot be read gives a `bad`
 * read that says why, so the next photo still gets its turn.
 */
export async function readPhoto(input: ReadPhotoInput, deps: PageDeps = {}): Promise<PageOutcome> {
  const yieldToUi = deps.yieldToUi ?? (() => new Promise<void>((done) => setTimeout(done, 0)));
  const { signal } = input;
  try {
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return { kind: 'stopped', failure: { kind: 'reader_unavailable' } };
    input.onStage('preparing', null);
    await yieldToUi();
    let prepared: Omit<PreparedPhoto, 'index'> | null;
    try {
      const how = { flat: input.flat === true, signal, yieldToUi };
      prepared = await preparePhoto(input.file, engine, deps, how);
    } catch (error) {
      if (signal.aborted) return CANCELLED;
      return bad(
        error instanceof ImageError ? failureFromImageError(error) : { kind: 'not_image' },
      );
    }
    if (prepared === null || signal.aborted) return CANCELLED;
    input.onPrepared?.({ index: input.index, ...prepared });
    const ready = (await input.ready?.()) ?? null;
    if (ready !== null)
      return ready === 'cancelled' ? CANCELLED : { kind: 'stopped', failure: ready };
    const page = await recognize(input, engine, prepared.image);
    if ('kind' in page) return page;
    if (page.lines.length === 0) return bad({ kind: 'reader_no_text' });
    await yieldToUi();
    // The size of the picture read makes each line's box a normalised position.
    const sized: OcrPage = { ...page, width: prepared.width, height: prepared.height };
    const layout = readReceiptLayout(
      sized,
      { currency: input.currency, locale: 'en' },
      input.index,
    );
    return { kind: 'ok', ocr: sized, layout };
  } catch {
    return signal.aborted ? CANCELLED : bad({ kind: 'unknown' });
  }
}

/**
 * The picture the reader would read of a photo, made before any reading, for the viewer. Null
 * when the photo cannot be prepared or the device has no reader. In memory only; no request.
 */
export async function previewPhoto(file: Blob, deps: PageDeps = {}): Promise<PreparedPhoto | null> {
  try {
    const engine = deps.engine ?? (await (deps.reader ?? deviceReader).engine());
    if (engine === null) return null;
    const prepared = await preparePhoto(file, engine, deps, { flat: false });
    return prepared === null ? null : { index: 0, ...prepared };
  } catch {
    return null;
  }
}
