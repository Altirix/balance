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
} from '@balance/receipt-reader';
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
  PDF_RENDER_WIDTH,
  PDF_STRIP_ASPECT,
} from './constants';
import { stripFiles, tallPictureStrips, type RgbaPicture, type TallDeps } from './tall';

/*
 * A receipt PDF to the parts the stitch reads. Text pages are read from their own text layer
 * (confidence 100, no OCR); scanned pages are rendered and read like photos. No canvas is larger
 * than `PDF_MAX_STRIP_PIXELS`. A PDF that slides one tall picture across its pages
 * (`paginatedImage`) gives that picture whole, cut at blank rows. The parts follow one another
 * with no overlap. DOM-free: the library and the canvas come in through `PdfDeps` (`lib.ts` in
 * the app, the Node build in the eval package).
 */

/** Thrown by `PdfDeps.open` when the library cannot give a document. */
export class PdfReadError extends Error {
  constructor(readonly code: 'locked' | 'damaged') {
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

/** An open PDF. `close` lets the document and its worker memory go. */
export interface PdfDocument {
  readonly pageCount: number;
  page(index: number): Promise<PdfPageData>;
  /** A PNG of rows `top` to `top + height` of the page's view. The canvas is let go before it returns. */
  render(
    index: number,
    view: { scale: number; rotation: number; top: number; height: number },
  ): Promise<Blob>;
  /** Pixels of the page's largest picture, or null when the library gives none. */
  picture(index: number): Promise<RgbaPicture | null>;
  close(): Promise<void>;
}

export interface PdfDeps {
  /** Opens the bytes; an abort of `signal` stops the library's work at once. */
  open: (bytes: Uint8Array, signal?: AbortSignal) => Promise<PdfDocument>;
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

type PdfOutcome =
  | { kind: 'ok'; pieces: PdfPiece[]; review: ReviewPieces }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

interface ReadPdfInput {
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

const fail = (failure: ScanFailure): PdfOutcome => ({ kind: 'failed', failure });

const CANCELLED: PdfOutcome = { kind: 'cancelled' };

/** Opens a receipt PDF and makes its parts. Never throws. */
export async function readPdf(input: ReadPdfInput, deps: PdfDeps): Promise<PdfOutcome> {
  const { file, signal } = input;
  if (file.size > PDF_MAX_BYTES) return fail({ kind: 'pdf_too_large' });
  let doc: PdfDocument | null = null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal.aborted) return CANCELLED;
    doc = await deps.open(bytes, signal);
    if (doc.pageCount > PDF_MAX_PAGES) return fail({ kind: 'pdf_too_many_pages' });
    if (doc.pageCount < 1) return fail({ kind: 'pdf_empty' });
    const pages: PdfPageData[] = [];
    for (let i = 0; i < doc.pageCount; i += 1) {
      pages.push(await doc.page(i));
      if (signal.aborted) return CANCELLED;
    }
    const image = paginatedImage(pages.map((p) => p.facts))
      ? await imagePieces(doc, pages.length, deps, signal)
      : null;
    // No picture from the library: the pages are rendered and read one by one.
    return image ?? (await pagePieces(doc, pages, input));
  } catch (error) {
    if (signal.aborted) return CANCELLED;
    const locked = error instanceof PdfReadError && error.code === 'locked';
    return fail({ kind: locked ? 'pdf_locked' : 'pdf_damaged' });
  } finally {
    await doc?.close().catch(() => undefined);
  }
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

/**
 * How a page is cut for rendering. A text page is turned so its main text runs left to right (a
 * sideways slip reads upright) and cut between lines, each strip with its own lines. A scanned
 * page is cut at the strip limit, its strips left for the reader (`ocr` null).
 */
function cutPage(
  page: PdfPageData,
  text: boolean,
  scale: number,
): { rotation: number; width: number; strips: { strip: TallStrip; ocr: OcrPage | null }[] } {
  const upright = page.viewport(scale, page.rotate);
  const rotation = text
    ? (page.rotate + textRotation(page.items, upright.transform)) % 360
    : page.rotate;
  const view = page.viewport(scale, rotation);
  const width = Math.round(view.width);
  const most = stripHeight(width, PDF_STRIP_ASPECT);
  // No more than `PDF_MAX_STRIPS` strips are ever drawn, so the page is planned no further down:
  // a crafted page box millions of points tall must not make millions of strips (review IP-3).
  const height = Math.min(Math.round(view.height), most * PDF_MAX_STRIPS);
  if (!text) {
    const strips = gapStrips(height, most, () => false);
    return { rotation, width, strips: strips.map((strip) => ({ strip, ocr: null })) };
  }
  const whole = ocrPageFromTextItems(page.items, { viewport: view.transform, width, height });
  const boxes = whole.lines.flatMap((l) =>
    l.bbox === null || l.bbox === undefined ? [] : [l.bbox],
  );
  const strips = boxStrips(height, boxes, most);
  return {
    rotation,
    width,
    strips: strips.flatMap((strip) => {
      const ocr = stripPage(whole, strip);
      return ocr.lines.length === 0 ? [] : [{ strip, ocr }];
    }),
  };
}

/** A rendered strip of a text page, read at once from its own lines. */
function textRead(
  ocr: OcrPage,
  image: Blob,
  at: number,
  size: { width: number; height: number },
  currency: string,
): Pick<PdfPiece, 'read' | 'prepared'> {
  return {
    read: { kind: 'ok', ocr, layout: readReceiptLayout(ocr, { currency, locale: 'en' }, at) },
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
  };
}

/**
 * The parts of each page, rendered strip by strip: a text page read from its text layer, a
 * scanned page left for the reader, an empty page skipped.
 */
async function pagePieces(
  doc: PdfDocument,
  pages: readonly PdfPageData[],
  { currency, signal }: ReadPdfInput,
): Promise<PdfOutcome> {
  const pieces: PdfPiece[] = [];
  const pictured: number[] = [];
  for (const [index, page] of pages.entries()) {
    const kind = pdfPageKind(page.facts);
    if (kind === 'empty') continue;
    if (kind === 'picture') pictured.push(index + 1);
    const scale = renderScale(page.viewport(1, page.rotate).width);
    const { rotation, width, strips } = cutPage(page, kind === 'text', scale);
    for (const [k, { strip, ocr }] of strips.entries()) {
      if (pieces.length >= PDF_MAX_STRIPS) break;
      const height = strip.y1 - strip.y0;
      const image = await doc.render(index, { scale, rotation, top: strip.y0, height });
      const file = new File([image], `pdf-page-${index + 1}-${k + 1}.png`, { type: 'image/png' });
      const at = pieces.length;
      if (ocr === null) pieces.push({ file, read: null, prepared: null });
      else pieces.push({ file, ...textRead(ocr, image, at, { width, height }, currency) });
    }
    if (signal.aborted) return CANCELLED;
    if (pieces.length >= PDF_MAX_STRIPS) break;
  }
  if (pieces.length === 0) return fail({ kind: 'pdf_empty' });
  return {
    kind: 'ok',
    pieces,
    review: { kind: 'pdf', pages: pages.length, pictured, image: false },
  };
}
