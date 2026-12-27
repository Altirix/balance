import { canvasPng, rgbaPng, releaseCanvas } from '../canvas';
import type { PageViewport, PDFPageProxy } from 'pdfjs-dist';
import { PDF_ASSET_BASE } from './constants';
import { openPdfjs } from './open';
import { READER_LOAD_TIMEOUT_MS, withinTime } from '../time-limit';
import { PdfReadError, type PdfDeps, type PdfDocument } from './read';

// pdf.js in the app, loaded at the first PDF. Each document gets a module worker of the app's
// own origin, and its data files come from `PDF_ASSET_BASE`. Set for the strict CSP: no font
// faces, no scripting, no XFA; a page is only drawn to a canvas, one strip at a time.

/** The worker says it is ready with its first message, once its code is here. */
function ready(port: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    port.addEventListener('message', () => resolve(), { once: true });
    port.addEventListener('error', () => reject(new PdfReadError('not_loaded')), { once: true });
  });
}

/** The library and its worker, before the time limits of the document start. */
async function loadPdfjs(signal?: AbortSignal) {
  const port = new Worker(new URL('./pdf.worker.ts', import.meta.url), {
    type: 'module',
    name: 'pdfjs',
  });
  try {
    const both = Promise.all([import('pdfjs-dist'), ready(port)]);
    const [pdfjs] = await withinTime(both, READER_LOAD_TIMEOUT_MS, signal);
    return { pdfjs, port };
  } catch {
    port.terminate();
    throw new PdfReadError('not_loaded');
  }
}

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

async function openPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<PdfDocument> {
  const { pdfjs, port } = await loadPdfjs(signal);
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
