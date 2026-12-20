import { createStore } from '../../state/store';
import type { PdfDocument } from '../scan/pdf/read';
import type { PageLine } from './pdf-lines';

// The pages of a PDF attachment as pictures. pdf.js is set up as for a scanned receipt (no
// scripting, forms or fonts; a canvas only) and loaded at the first PDF. Drawn pages are kept a
// while, so the tile and the sheet share one drawing.

/** Width in pixels, and most pixels so a very tall page keeps the canvas memory small. */
export interface PdfDrawSize {
  readonly width: number;
  readonly maxPixels: number;
}

export const PDF_VIEW_WIDTH = 900;
export const PDF_VIEW_MAX_PIXELS = 2_400_000;

/** The tile and the Photos sheet. */
export const PDF_SHEET_SIZE: PdfDrawSize = {
  width: PDF_VIEW_WIDTH,
  maxPixels: PDF_VIEW_MAX_PIXELS,
};

/** The full-screen view: twice the sheet's width, under the iOS canvas limit (16.7M pixels). */
export const PDF_ZOOM_SIZE: PdfDrawSize = { width: 1800, maxPixels: 6_000_000 };

/** Drawn pages kept in memory, the least recently used let go first. */
const PDF_VIEW_KEPT_PAGES = 24;

export interface PdfPagePicture {
  readonly picture: Blob;
  readonly width: number;
  readonly height: number;
  /** Printed lines from the text layer, as shares of the page; none on a scanned page. */
  readonly lines: readonly PageLine[];
  readonly pages: number;
}

export type OpenPdf = (bytes: Uint8Array) => Promise<PdfDocument>;

/** pdf.js in the app, loaded on first use. */
export const openInApp: OpenPdf = async (bytes) =>
  (await import('../scan/pdf/lib')).browserPdf.open(bytes);

const kept = new Map<string, Promise<PdfPagePicture>>();

/** The page count of each PDF attachment that had a page drawn. */
const pageCounts = createStore<Readonly<Record<string, number>>>({});

export function notePdfPages(id: string, pages: number): void {
  pageCounts.set((counts) => (counts[id] === pages ? counts : { ...counts, [id]: pages }));
}

export function usePdfPageCount(id: string): number | null {
  return pageCounts.use()[id] ?? null;
}

/** Tests. */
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
 * Page `index` (from 0, past the end the last) of the PDF attachment `id` as a PNG drawn at
 * `size`. Throws `PdfReadError` for a locked or damaged file.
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
