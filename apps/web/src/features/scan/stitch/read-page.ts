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
import { decodeWithCanvas, greyPng, type DecodedPixels } from '../canvas';
import { failureFromImageError, OcrError, type ScanFailure } from '../failure';
import { OCR_MAX_SIDE } from '../constants';
import { deviceReader, type DeviceReader, type OcrEngine } from '../ocr/device';
import { DIGITAL_READ_WIDTH } from '../pdf/constants';
import type { PhotoRead } from './photos';

// One photo of a receipt to a page of lines: the image pipeline (upright, no metadata), the
// pixels, the paper made straight and prepared as the engine declares, the reader, and the layout
// reader. Each big buffer is let go as soon as the next step has it. No request.

export type DeviceStage = 'preparing' | 'download' | 'loading' | 'reading';

export interface PageDeps {
  prepare?: (file: Blob, options: { maxSide: number }) => Promise<PreparedImage>;
  decode?: (image: Blob) => Promise<DecodedPixels>;
  encode?: (grey: GreyImage) => Promise<Blob>;
  reader?: DeviceReader;
  engine?: OcrEngine;
  yieldToUi?: () => Promise<void>;
  /** Width a digital picture is read at. Default `DIGITAL_READ_WIDTH`; the eval tries others. */
  digitalWidth?: number;
}

export interface ReadPhotoInput {
  file: Blob;
  currency: string;
  index: number;
  signal: AbortSignal;
  onStage: (stage: DeviceStage, share: number | null) => void;
  onPrepared?: (prepared: PreparedPhoto) => void;
  /**
   * A page of a scanned PDF: no paper edges are looked for (grain and the page border can pass
   * for edges and turn the picture).
   */
  flat?: boolean;
  /** Called after the picture is prepared and before it is read: the reader files are ready. */
  ready?: () => Promise<ScanFailure | 'cancelled' | null>;
}

export interface PreparedPhoto {
  index: number;
  image: Blob;
  width: number;
  height: number;
  steps: readonly string[];
  outline: readonly OutlinePoint[] | null;
  photoWidth: number;
  photoHeight: number;
  engine: string;
}

/** `stopped`: the reader cannot read on this device now, so the run ends. */
export type PageOutcome =
  PhotoRead | { kind: 'cancelled' } | { kind: 'stopped'; failure: ScanFailure };

const DIGITAL_STEPS: readonly string[] = ['digital', 'grey', 'scaled'];

/** Most pixels of a lossless picture read from its own bytes (a tall screenshot is cut first). */
const LOSSLESS_MAX_PIXELS = OCR_MAX_SIDE * OCR_MAX_SIDE;

const CANCELLED: PageOutcome = { kind: 'cancelled' };
const bad = (failure: ScanFailure): PageOutcome => ({ kind: 'bad', failure });

const ENGINE_FAILURES = {
  timeout: bad({ kind: 'reader_timeout' }),
  memory: { kind: 'stopped', failure: { kind: 'reader_unavailable' } },
  load: { kind: 'stopped', failure: { kind: 'reader_unavailable' } },
  failed: bad({ kind: 'unknown' }),
  aborted: CANCELLED,
} as const satisfies Record<OcrError['code'], PageOutcome>;

/**
 * The pixels of a PNG that looks born digital, decoded from the file itself: the lossy copy of
 * the image pipeline would blur the exact white the digital test needs. Null for any other file.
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

async function decodePhoto(file: Blob, deps: PageDeps): Promise<DecodedPixels> {
  const lossless = await losslessPixels(file, deps);
  if (lossless !== null) return lossless;
  const prepared = await (deps.prepare ?? prepareImage)(file, { maxSide: OCR_MAX_SIDE });
  return (deps.decode ?? decodeWithCanvas)(prepared.blob);
}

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
    const image = await (deps.encode ?? greyPng)(view.image);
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
