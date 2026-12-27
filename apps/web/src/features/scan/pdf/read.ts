import {
  blankStrips,
  boxStrips,
  digitalGrey,
  gapStrips,
  looksDigital,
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
  TALL_MAX_STRIPS,
  TALL_PICTURE_ASPECT,
  TALL_STRIP_ASPECT,
} from './constants';

// A receipt PDF to the parts the stitch reads: text pages from their own text layer (no OCR),
// scanned pages rendered and read like photos, one tall slid picture cut at blank rows. DOM-free.

export class PdfReadError extends Error {
  constructor(readonly code: 'locked' | 'damaged' | 'not_loaded') {
    super(code);
    this.name = 'PdfReadError';
  }
}

export interface PdfPageData {
  facts: PdfPageFacts;
  items: readonly PdfTextItem[];
  rotate: number;
  viewport: (
    scale: number,
    rotation: number,
  ) => { transform: PdfMatrix; width: number; height: number };
}

/** `close` lets the document and its worker memory go. */
export interface PdfDocument {
  readonly pageCount: number;
  page(index: number): Promise<PdfPageData>;
  render(
    index: number,
    view: { scale: number; rotation: number; top: number; height: number },
  ): Promise<Blob>;
  picture(index: number): Promise<RgbaPicture | null>;
  close(): Promise<void>;
}

export interface PdfDeps {
  open: (bytes: Uint8Array, signal?: AbortSignal) => Promise<PdfDocument>;
  encode: TallDeps['encode'];
  stripAspect?: number;
}

export interface PdfPiece {
  file: File;
  read: PhotoRead | null;
  prepared: PreparedPhoto | null;
}

/** Which page of the PDF is being read or drawn. */
export interface PageAt {
  index: number;
  count: number;
}

export type PdfStage = 'opening' | 'page_reading' | 'page_drawing';

type PdfOutcome =
  | { kind: 'ok'; pieces: PdfPiece[]; review: ReviewPieces }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'cancelled' };

export interface ReadPdfInput {
  file: Blob;
  currency: string;
  signal: AbortSignal;
  /** `share` is of the whole PDF: each page is read, then each is drawn. */
  onStage?: (stage: PdfStage, share: number, page: PageAt | null) => void;
}

const FAILURES = {
  locked: { kind: 'pdf_locked' },
  damaged: { kind: 'pdf_damaged' },
  not_loaded: { kind: 'reader_download' },
} as const satisfies Record<PdfReadError['code'], ScanFailure>;

function renderScale(width: number): number {
  if (!(width > 0)) return PDF_MIN_SCALE;
  return Math.min(PDF_MAX_SCALE, Math.max(PDF_MIN_SCALE, PDF_RENDER_WIDTH / width));
}

function stripHeight(width: number, aspect: number): number {
  return Math.max(
    1,
    Math.floor(Math.min(width * aspect, PDF_MAX_STRIP_PIXELS / Math.max(1, width))),
  );
}

/** The lines of one strip of a text page, their boxes moved into the strip. */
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

export async function readPdf(input: ReadPdfInput, deps: PdfDeps): Promise<PdfOutcome> {
  const { file, signal } = input;
  if (file.size > PDF_MAX_BYTES) return fail({ kind: 'pdf_too_large' });
  let doc: PdfDocument | null = null;
  try {
    input.onStage?.('opening', 0, null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal.aborted) return CANCELLED;
    doc = await deps.open(bytes, signal);
    if (doc.pageCount > PDF_MAX_PAGES) return fail({ kind: 'pdf_too_many_pages' });
    if (doc.pageCount < 1) return fail({ kind: 'pdf_empty' });
    const pages: PdfPageData[] = [];
    for (let i = 0; i < doc.pageCount; i += 1) {
      const at = { index: i + 1, count: doc.pageCount };
      input.onStage?.('page_reading', i / (2 * at.count), at);
      pages.push(await doc.page(i));
      if (signal.aborted) return CANCELLED;
    }
    const image = paginatedImage(pages.map((p) => p.facts))
      ? await imagePieces(doc, pages.length, deps, signal)
      : null;
    return image ?? (await pagePieces(doc, pages, input));
  } catch (error) {
    if (signal.aborted) return CANCELLED;
    return fail(FAILURES[error instanceof PdfReadError ? error.code : 'damaged']);
  } finally {
    await doc?.close().catch(() => undefined);
  }
}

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
 * A text page is turned so its main text runs left to right and cut between lines.
 * A scanned page is cut at the strip limit, its strips left for the reader (`ocr` null).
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
  // No more than `PDF_MAX_STRIPS` strips are ever drawn: a crafted page box millions of points
  // tall must not make millions of strips (review IP-3).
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

async function pagePieces(
  doc: PdfDocument,
  pages: readonly PdfPageData[],
  { currency, signal, onStage }: ReadPdfInput,
): Promise<PdfOutcome> {
  const pieces: PdfPiece[] = [];
  const pictured: number[] = [];
  for (const [index, page] of pages.entries()) {
    const at = { index: index + 1, count: pages.length };
    onStage?.('page_drawing', (at.count + index) / (2 * at.count), at);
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
      if (ocr === null) pieces.push({ file, read: null, prepared: null });
      else
        pieces.push({ file, ...textRead(ocr, image, pieces.length, { width, height }, currency) });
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

export interface RgbaPicture {
  readonly rgba: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
}

/** Null when it is not tall or does not look digital. `force` skips the digital test (a slid PDF). */
export function tallPictureStrips(
  picture: RgbaPicture,
  force = false,
  aspect = TALL_STRIP_ASPECT,
): TallStrip[] | null {
  const { rgba, width, height } = picture;
  if (!(width > 0 && height > TALL_PICTURE_ASPECT * width)) return null;
  if (!force && !looksDigital(rgba, width, height)) return null;
  const grey = digitalGrey(rgba, width, height, null);
  const most = Math.max(width * aspect, (height / TALL_MAX_STRIPS) * 1.1);
  const strips = blankStrips(grey, most);
  return strips.length > 1 ? strips : null;
}

/** Transparent pixels put on white. */
export function cropOnWhite(picture: RgbaPicture, strip: TallStrip): Uint8ClampedArray {
  const { rgba, width } = picture;
  const out = new Uint8ClampedArray(width * (strip.y1 - strip.y0) * 4);
  for (let o = 0, i = strip.y0 * width * 4; o < out.length; o += 4, i += 4) {
    const a = (rgba[i + 3] ?? 255) / 255;
    out[o] = Math.round((rgba[i] ?? 0) * a + 255 * (1 - a));
    out[o + 1] = Math.round((rgba[i + 1] ?? 0) * a + 255 * (1 - a));
    out[o + 2] = Math.round((rgba[i + 2] ?? 0) * a + 255 * (1 - a));
    out[o + 3] = 255;
  }
  return out;
}

export interface TallDeps {
  decode: (file: Blob) => Promise<RgbaPicture & { release?: () => void }>;
  encode: (rgba: Uint8ClampedArray, width: number, height: number) => Promise<Blob>;
}

/** PNG only: a lossy file is not judged digital. Never throws. */
export async function splitTallFile(file: File, deps: TallDeps): Promise<File[] | null> {
  if (file.type !== 'image/png') return null;
  let decoded: (RgbaPicture & { release?: () => void }) | null = null;
  try {
    decoded = await deps.decode(file);
    return await stripFiles(decoded, tallPictureStrips(decoded), deps, 'screenshot');
  } catch {
    return null;
  } finally {
    decoded?.release?.();
  }
}

export async function stripFiles(
  picture: RgbaPicture,
  strips: readonly TallStrip[] | null,
  deps: Pick<TallDeps, 'encode'>,
  stem: string,
): Promise<File[] | null> {
  if (strips === null) return null;
  const files: File[] = [];
  for (const [k, strip] of strips.entries()) {
    const blob = await deps.encode(cropOnWhite(picture, strip), picture.width, strip.y1 - strip.y0);
    files.push(new File([blob], `${stem}-${k + 1}.png`, { type: 'image/png' }));
  }
  return files;
}
