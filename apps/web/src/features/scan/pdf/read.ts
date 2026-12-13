import {
  boxStrips,
  gapStrips,
  ocrPageFromTextItems,
  paginatedImage,
  pdfPageKind,
  readReceiptLayout,
  textRotation,
  type OcrLine,
  type OcrPage,
  type PdfMatrix,
  type PdfPageFacts,
  type PdfTextItem,
  type TallStrip,
} from '@balance/core';
import type { ScanFailure } from '../failure';
import type { ReviewPieces } from '../review';
import type { PreparedPhoto } from '../stitch/read-page';
import type { PhotoRead } from '../stitch/photos';
import {
  PDF_MAX_BYTES,
  PDF_MAX_PAGES,
  PDF_MAX_SCALE,
  PDF_MAX_STRIP_PIXELS,
  PDF_MAX_STRIPS,
  PDF_MIN_SCALE,
  PDF_PICTURE_STRIP_ASPECT,
  PDF_RENDER_WIDTH,
  PDF_TEXT_STRIP_ASPECT,
} from './constants';
import { stripFiles, tallPictureStrips, type RgbaPicture, type TallDeps } from './tall';

/*
 * A receipt PDF to the parts the stitch reads (02 Architecture 13.6, 04 Algorithms 3.13). Each
 * page is told apart by `pdfPageKind`:
 *
 * - a text page is rendered for the viewer, and its lines come from its own text layer
 *   (`ocrPageFromTextItems`): read at once, confidence 100, no OCR;
 * - a picture page (a scan) is rendered and left unread: the stitch reads it like a photo;
 * - an empty page is skipped.
 *
 * A tall page is rendered in strips, cut between lines (text) or at the strip limit (picture),
 * so no canvas is larger than `PDF_MAX_STRIP_PIXELS`. A PDF that slides one tall picture across
 * its pages (`paginatedImage`) gives that picture whole, cut at blank rows (`tallPictureStrips`).
 * The parts follow one another with no overlap, and the stitch joins them that way.
 *
 * DOM-free: the PDF library and the canvas come in through `PdfDeps` (`lib.ts` in the app, the
 * Node build of the library in the eval package). The PDF goes nowhere.
 */

/** Why the PDF library could not give a document. */
export type PdfOpenError = 'locked' | 'damaged';

/** Thrown by `PdfDeps.open`. */
export class PdfReadError extends Error {
  constructor(readonly code: PdfOpenError) {
    super(code);
    this.name = 'PdfReadError';
  }
}

/** One page as the PDF library gives it. */
export interface PdfPageData {
  /** Text, size (points, turned by the page's own rotation) and pictures of the page. */
  facts: PdfPageFacts;
  items: readonly PdfTextItem[];
  /** The page's own rotation (0, 90, 180, 270). */
  rotate: number;
  /** The view matrix and size in pixels at this scale and clockwise rotation (`PageViewport`). */
  viewport: (
    scale: number,
    rotation: number,
  ) => { transform: PdfMatrix; width: number; height: number };
}

/** What to render of a page: the view, and the rows `top` to `top + height` of it. */
export interface PdfRenderView {
  scale: number;
  rotation: number;
  top: number;
  height: number;
}

/** An open PDF. `close` lets the document and its worker memory go. */
export interface PdfDocument {
  readonly pageCount: number;
  page(index: number): Promise<PdfPageData>;
  /** A PNG of one strip of the page. The canvas is let go before it returns. */
  render(index: number, view: PdfRenderView): Promise<Blob>;
  /** Pixels of the page's largest picture, or null when the library gives none. */
  picture(index: number): Promise<RgbaPicture | null>;
  close(): Promise<void>;
}

/** Seams of the PDF read. */
export interface PdfDeps {
  open: (bytes: Uint8Array) => Promise<PdfDocument>;
  /** PNG of RGBA pixels: the strips of a slid picture. */
  encode: TallDeps['encode'];
  /** Height over width of a strip of a slid picture. Default `TALL_STRIP_ASPECT`; for the eval. */
  stripAspect?: number;
}

/** One part of a PDF for the stitch: a picture file, and its lines when they are known. */
export interface PdfPiece {
  file: File;
  /** The lines of a text page; null for a picture page, which the stitch reads. */
  read: PhotoRead | null;
  /** The rendering as the viewer shows it; null for a picture page (the stitch makes it). */
  prepared: PreparedPhoto | null;
}

export type PdfOutcome =
  | { kind: 'ok'; pieces: PdfPiece[]; review: ReviewPieces }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

export interface ReadPdfInput {
  file: Blob;
  currency: string;
  signal: AbortSignal;
}

/** The scale of a page `width` points wide, so it renders `PDF_RENDER_WIDTH` pixels wide. */
function renderScale(width: number): number {
  if (!(width > 0)) return PDF_MIN_SCALE;
  return Math.min(PDF_MAX_SCALE, Math.max(PDF_MIN_SCALE, PDF_RENDER_WIDTH / width));
}

/** Most rows of one strip of a rendering `width` pixels wide. */
function stripHeight(width: number, aspect: number): number {
  return Math.max(
    1,
    Math.floor(Math.min(width * aspect, PDF_MAX_STRIP_PIXELS / Math.max(1, width))),
  );
}

/**
 * The lines of one strip of a text page: those whose box centre is in the strip, their boxes
 * moved into the strip.
 */
export function stripPage(page: OcrPage, strip: TallStrip): OcrPage {
  const lines: OcrLine[] = [];
  for (const line of page.lines) {
    const box = line.bbox ?? null;
    if (box === null) {
      if (strip.y0 === 0) lines.push(line);
      continue;
    }
    const mid = (box.y0 + box.y1) / 2;
    if (mid < strip.y0 || mid >= strip.y1) continue;
    lines.push({ ...line, bbox: { ...box, y0: box.y0 - strip.y0, y1: box.y1 - strip.y0 } });
  }
  return page.width === undefined
    ? { lines }
    : { lines, width: page.width, height: strip.y1 - strip.y0 };
}

const fail = (kind: ScanFailure['kind']): PdfOutcome =>
  ({ kind: 'failed', failure: { kind } }) as PdfOutcome;

const CANCELLED: PdfOutcome = { kind: 'cancelled' };

/** Opens a receipt PDF and makes its parts. Never throws. */
export async function readPdf(input: ReadPdfInput, deps: PdfDeps): Promise<PdfOutcome> {
  const { file, signal } = input;
  if (file.size > PDF_MAX_BYTES) return fail('pdf_too_large');
  let doc: PdfDocument | null = null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal.aborted) return CANCELLED;
    const opened = await openDoc(bytes, deps, signal);
    if ('kind' in opened) return opened;
    doc = opened;
    const pages = await loadPages(doc, signal);
    if (!Array.isArray(pages)) return pages;
    const image = paginatedImage(pages.map((p) => p.facts))
      ? await imagePieces(doc, pages.length, deps, signal)
      : null;
    // No picture from the library: the pages are rendered and read one by one.
    return image ?? (await pagePieces(doc, pages, input));
  } catch {
    return signal.aborted ? CANCELLED : fail('pdf_damaged');
  } finally {
    await doc?.close().catch(() => undefined);
  }
}

/** Opens the document, or says why it cannot be read. */
async function openDoc(
  bytes: Uint8Array,
  deps: PdfDeps,
  signal: AbortSignal,
): Promise<PdfDocument | PdfOutcome> {
  try {
    return await deps.open(bytes);
  } catch (error) {
    if (signal.aborted) return CANCELLED;
    return fail(
      error instanceof PdfReadError && error.code === 'locked' ? 'pdf_locked' : 'pdf_damaged',
    );
  }
}

/** Every page, after the page count is checked. */
async function loadPages(
  doc: PdfDocument,
  signal: AbortSignal,
): Promise<PdfPageData[] | PdfOutcome> {
  if (doc.pageCount > PDF_MAX_PAGES) return fail('pdf_too_many_pages');
  if (doc.pageCount < 1) return fail('pdf_empty');
  const pages: PdfPageData[] = [];
  for (let i = 0; i < doc.pageCount; i += 1) {
    pages.push(await doc.page(i));
    if (signal.aborted) return CANCELLED;
  }
  return pages;
}

/** One tall picture split over pages: its strips, or null when the library gives no picture. */
async function imagePieces(
  doc: PdfDocument,
  count: number,
  deps: PdfDeps,
  signal: AbortSignal,
): Promise<PdfOutcome | null> {
  const picture = await doc.picture(0);
  if (signal.aborted) return CANCELLED;
  if (picture === null) return null;
  const strips = tallPictureStrips(picture, true, deps.stripAspect) ?? [
    { y0: 0, y1: picture.height },
  ];
  const files = await stripFiles(picture, strips, deps, 'pdf-picture');
  if (files === null || files.length === 0) return null;
  return {
    kind: 'ok',
    pieces: files.map((f) => ({ file: f, read: null, prepared: null })),
    review: { kind: 'pdf', pages: count, pictured: [], image: true },
  };
}

/** The pieces of each page: text pages read from the text layer, scanned pages left to read. */
async function pagePieces(
  doc: PdfDocument,
  pages: readonly PdfPageData[],
  input: ReadPdfInput,
): Promise<PdfOutcome> {
  const pieces: PdfPiece[] = [];
  const pictured: number[] = [];
  for (const [index, page] of pages.entries()) {
    const kind = pdfPageKind(page.facts);
    if (kind === 'empty') continue;
    const scale = renderScale(page.viewport(1, page.rotate).width);
    if (kind === 'picture') pictured.push(index + 1);
    const made =
      kind === 'text'
        ? await textPieces(doc, index, page, scale, pieces.length, input.currency)
        : await picturePieces(doc, index, page, scale, pieces.length);
    if (input.signal.aborted) return CANCELLED;
    pieces.push(...made);
    if (pieces.length >= PDF_MAX_STRIPS) break;
  }
  if (pieces.length === 0) return fail('pdf_empty');
  return {
    kind: 'ok',
    pieces: pieces.slice(0, PDF_MAX_STRIPS),
    review: { kind: 'pdf', pages: pages.length, pictured, image: false },
  };
}

/** The strips of a text page: rendered for the viewer, read from the text layer. */
async function textPieces(
  doc: PdfDocument,
  index: number,
  page: PdfPageData,
  scale: number,
  first: number,
  currency: string,
): Promise<PdfPiece[]> {
  // Turned so the main text runs left to right: a sideways slip reads upright.
  const upright = page.viewport(scale, page.rotate);
  const rotation = (page.rotate + textRotation(page.items, upright.transform)) % 360;
  const view = page.viewport(scale, rotation);
  const width = Math.round(view.width);
  const height = Math.round(view.height);
  const whole = ocrPageFromTextItems(page.items, { viewport: view.transform, width, height });
  const boxes = whole.lines.flatMap((l) =>
    l.bbox === null || l.bbox === undefined ? [] : [l.bbox],
  );
  const strips = boxStrips(height, boxes, stripHeight(width, PDF_TEXT_STRIP_ASPECT));
  const pieces: PdfPiece[] = [];
  for (const strip of strips) {
    const part = stripPage(whole, strip);
    if (part.lines.length === 0) continue;
    const at = first + pieces.length;
    const image = await doc.render(index, {
      scale,
      rotation,
      top: strip.y0,
      height: strip.y1 - strip.y0,
    });
    const layout = readReceiptLayout(part, { currency, locale: 'en' }, at);
    const size = { width, height: strip.y1 - strip.y0 };
    pieces.push({
      file: new File([image], `pdf-page-${index + 1}-${pieces.length + 1}.png`, {
        type: 'image/png',
      }),
      read: { kind: 'ok', ocr: part, layout },
      prepared: {
        index: at,
        image,
        ...size,
        steps: ['pdf_rendered'],
        outline: null,
        photoWidth: size.width,
        photoHeight: size.height,
        engine: 'pdf-text',
      },
    });
  }
  return pieces;
}

/** The strips of a scanned page: rendered, left for the reader. */
async function picturePieces(
  doc: PdfDocument,
  index: number,
  page: PdfPageData,
  scale: number,
  first: number,
): Promise<PdfPiece[]> {
  const view = page.viewport(scale, page.rotate);
  const width = Math.round(view.width);
  const height = Math.round(view.height);
  const strips = gapStrips(height, stripHeight(width, PDF_PICTURE_STRIP_ASPECT), () => false);
  const pieces: PdfPiece[] = [];
  for (const [k, strip] of strips.entries()) {
    if (first + pieces.length >= PDF_MAX_STRIPS) break;
    const image = await doc.render(index, {
      scale,
      rotation: page.rotate,
      top: strip.y0,
      height: strip.y1 - strip.y0,
    });
    pieces.push({
      file: new File([image], `pdf-page-${index + 1}-${k + 1}.png`, { type: 'image/png' }),
      read: null,
      prepared: null,
    });
  }
  return pieces;
}
