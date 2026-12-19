import { canvasPng, rgbaPng, releaseCanvas } from '../canvas';
import type { PageViewport, PDFPageProxy } from 'pdfjs-dist';
import { PDF_ASSET_BASE } from './constants';
import { openPdfjs } from './open';
import type { PdfDeps, PdfDocument } from './read';

/*
 * pdf.js in the app. Loaded with a dynamic import at the first PDF, so
 * the entry chunk does not grow. Each document gets a module worker of the app's own origin,
 * ended with the document (or at once when it runs over its bounds, `open.ts`), and its data
 * files (standard fonts, character maps, image decoders) come from `PDF_ASSET_BASE` on the
 * same origin, cached on first use like the OCR files. Set for the strict CSP: no font faces
 * (glyphs are drawn as paths), no system fonts, no scripting, no XFA, no text layer or viewer
 * DOM. A page is only ever drawn to a canvas, one strip at a time, and the canvas is let go.
 */

type Pdfjs = typeof import('pdfjs-dist');

let loaded: Promise<Pdfjs> | null = null;

async function library(): Promise<Pdfjs> {
  loaded ??= import('pdfjs-dist');
  try {
    return await loaded;
  } catch (error) {
    loaded = null;
    throw error;
  }
}

/** Draws rows `top` to `top + height` of a page to a canvas, then to a PNG. */
async function renderStrip(
  page: PDFPageProxy,
  viewport: PageViewport,
  top: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(height));
  try {
    const task = page.render({
      canvas,
      viewport,
      // Moves the strip to the top of the canvas.
      transform: [1, 0, 0, 1, 0, -top],
      // No forms, links or notes: only the printed page.
      annotationMode: 0,
      background: 'rgb(255,255,255)',
    });
    await task.promise;
    return await canvasPng(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Opens a PDF with pdf.js in a worker of its own. Throws `PdfReadError` for a locked or damaged
 * file, one that runs over its bounds, or an abort.
 */
async function openPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<PdfDocument> {
  const pdfjs = await library();
  const port = new Worker(new URL('./pdf.worker.ts', import.meta.url), {
    type: 'module',
    name: 'pdfjs',
  });
  const worker = pdfjs.PDFWorker.create({ port });
  const endWorker = () => {
    worker.destroy();
    port.terminate();
  };
  return openPdfjs(
    { pdfjs, assets: PDF_ASSET_BASE, worker, endWorker, render: renderStrip },
    bytes,
    signal,
  );
}

export const browserPdf: PdfDeps = { open: openPdf, encode: rgbaPng };
