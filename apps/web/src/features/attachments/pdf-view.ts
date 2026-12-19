import { createStore } from '../../state/create-store';
import type { PdfDocument } from '../scan/pdf/read';
import type { PageLine } from './pdf-lines';

/*
 * The pages of a PDF attachment (a bill) as pictures, for its tile and the Photos sheet. The
 * PDF is opened with the same pdf.js set-up as a scanned receipt PDF (no scripting, no forms,
 * no fonts, drawn to a canvas only), loaded at the first PDF so other screens do not carry it.
 * Drawn pages are kept for a while, so the tile and the sheet share one drawing.
 */

/** How large a page is drawn: its width in pixels, and its most pixels for a very tall page. */
export interface PdfDrawSize {
  readonly width: number;
  readonly maxPixels: number;
}

/** Width a PDF page is drawn at, in pixels: sharp in the sheet, scaled down in the tile. */
export const PDF_VIEW_WIDTH = 900;

/** Most pixels of one drawn page, so a very tall page keeps the canvas memory small. */
export const PDF_VIEW_MAX_PIXELS = 2_400_000;

/** The tile and the Photos sheet. */
export const PDF_SHEET_SIZE: PdfDrawSize = {
  width: PDF_VIEW_WIDTH,
  maxPixels: PDF_VIEW_MAX_PIXELS,
};

/**
 * The full-screen view, where a bill is zoomed to read its small print: twice the sheet's width,
 * kept under the canvas limit of phone browsers (about 16.7 million pixels on iOS).
 */
export const PDF_ZOOM_SIZE: PdfDrawSize = { width: 1800, maxPixels: 6_000_000 };

/** Drawn pages kept in memory, the oldest let go first. */
const PDF_VIEW_KEPT_PAGES = 24;

/** One drawn page of a PDF, its size in pixels, its printed lines and the page count of the file. */
export interface PdfPagePicture {
  readonly picture: Blob;
  readonly width: number;
  readonly height: number;
  /** Whole printed lines from the text layer, as shares of the page; none on a scanned page. */
  readonly lines: readonly PageLine[];
  readonly pages: number;
}

/** Opens PDF bytes. Production: pdf.js in the app (`browserPdf`), loaded on first use. */
export type OpenPdf = (bytes: Uint8Array) => Promise<PdfDocument>;

const openInApp: OpenPdf = async (bytes) =>
  (await import('../scan/pdf/lib')).browserPdf.open(bytes);

const kept = new Map<string, Promise<PdfPagePicture>>();

/** The page count of each PDF attachment that had a page drawn, by attachment ID. */
const pageCounts = createStore<Readonly<Record<string, number>>>({});

/** Notes the page count of a PDF attachment, read from a drawn page. */
export function notePdfPages(id: string, pages: number): void {
  pageCounts.set((counts) => (counts[id] === pages ? counts : { ...counts, [id]: pages }));
}

/** The page count of a PDF attachment once one of its pages was drawn, else null. */
export function usePdfPageCount(id: string): number | null {
  return pageCounts.use()[id] ?? null;
}

/** Forgets the drawn pages (tests). */
export function forgetPdfPages(): void {
  kept.clear();
}

async function draw(
  file: Blob,
  index: number,
  open: OpenPdf,
  size: PdfDrawSize,
): Promise<PdfPagePicture> {
  const doc = await open(new Uint8Array(await file.arrayBuffer()));
  try {
    const at = Math.min(Math.max(0, index), doc.pageCount - 1);
    const page = await doc.page(at);
    const base = page.viewport(1, page.rotate);
    const scale = Math.min(
      size.width / base.width,
      Math.sqrt(size.maxPixels / (base.width * base.height)),
    );
    const view = page.viewport(scale, page.rotate);
    const picture = await doc.render(at, {
      scale,
      rotation: page.rotate,
      top: 0,
      height: view.height,
    });
    const width = Math.max(1, Math.round(view.width));
    const height = Math.max(1, Math.round(view.height));
    const { pageLines } = await import('./pdf-lines');
    const lines = pageLines(page.items, view.transform, width, height);
    return { picture, width, height, lines, pages: doc.pageCount };
  } finally {
    await doc.close();
  }
}

/**
 * Page `index` (from 0) of the PDF attachment `id` as a PNG drawn at `size`, with the page count.
 * A page past the end gives the last one. Throws `PdfReadError` for a locked or damaged file.
 */
export function pdfPagePicture(
  id: string,
  file: Blob,
  index: number,
  open: OpenPdf = openInApp,
  size: PdfDrawSize = PDF_SHEET_SIZE,
): Promise<PdfPagePicture> {
  const key = `${id}:${index}:${size.width}`;
  const known = kept.get(key);
  if (known !== undefined) {
    // Most recently used last.
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  const drawing = draw(file, index, open, size);
  kept.set(key, drawing);
  drawing.catch(() => kept.delete(key));
  for (const old of kept.keys()) {
    if (kept.size <= PDF_VIEW_KEPT_PAGES) break;
    kept.delete(old);
  }
  return drawing;
}
