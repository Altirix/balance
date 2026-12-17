import type { PdfDocument } from '../scan/pdf/read';

/*
 * The pages of a PDF attachment (a bill) as pictures, for its tile and the Photos sheet. The
 * PDF is opened with the same pdf.js set-up as a scanned receipt PDF (no scripting, no forms,
 * no fonts, drawn to a canvas only), loaded at the first PDF so other screens do not carry it.
 * Drawn pages are kept for a while, so the tile and the sheet share one drawing.
 */

/** Width a PDF page is drawn at, in pixels: sharp in the sheet, scaled down in the tile. */
export const PDF_VIEW_WIDTH = 900;

/** Most pixels of one drawn page, so a very tall page keeps the canvas memory small. */
export const PDF_VIEW_MAX_PIXELS = 2_400_000;

/** Drawn pages kept in memory, the oldest let go first. */
export const PDF_VIEW_KEPT_PAGES = 24;

/** One drawn page of a PDF and the page count of the file. */
export interface PdfPagePicture {
  readonly picture: Blob;
  readonly pages: number;
}

/** Opens PDF bytes. Production: pdf.js in the app (`browserPdf`), loaded on first use. */
export type OpenPdf = (bytes: Uint8Array) => Promise<PdfDocument>;

const openInApp: OpenPdf = async (bytes) =>
  (await import('../scan/pdf/lib')).browserPdf.open(bytes);

const kept = new Map<string, Promise<PdfPagePicture>>();

/** Forgets the drawn pages (tests). */
export function forgetPdfPages(): void {
  kept.clear();
}

async function draw(file: Blob, index: number, open: OpenPdf): Promise<PdfPagePicture> {
  const doc = await open(new Uint8Array(await file.arrayBuffer()));
  try {
    const at = Math.min(Math.max(0, index), doc.pageCount - 1);
    const page = await doc.page(at);
    const base = page.viewport(1, page.rotate);
    const scale = Math.min(
      PDF_VIEW_WIDTH / base.width,
      Math.sqrt(PDF_VIEW_MAX_PIXELS / (base.width * base.height)),
    );
    const view = page.viewport(scale, page.rotate);
    const picture = await doc.render(at, {
      scale,
      rotation: page.rotate,
      top: 0,
      height: view.height,
    });
    return { picture, pages: doc.pageCount };
  } finally {
    await doc.close();
  }
}

/**
 * Page `index` (from 0) of the PDF attachment `id` as a PNG, with the page count. A page past
 * the end gives the last one. Throws `PdfReadError` for a locked or damaged file.
 */
export function pdfPagePicture(
  id: string,
  file: Blob,
  index: number,
  open: OpenPdf = openInApp,
): Promise<PdfPagePicture> {
  const key = `${id}:${index}`;
  const known = kept.get(key);
  if (known !== undefined) {
    // Most recently used last.
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  const drawing = draw(file, index, open);
  kept.set(key, drawing);
  drawing.catch(() => kept.delete(key));
  while (kept.size > PDF_VIEW_KEPT_PAGES) kept.delete(kept.keys().next().value as string);
  return drawing;
}
