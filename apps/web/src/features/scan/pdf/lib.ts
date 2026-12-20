import { canvasPng, rgbaPng, releaseCanvas } from '../canvas';
import type { PageViewport, PDFPageProxy } from 'pdfjs-dist';
import { PDF_ASSET_BASE } from './constants';
import { openPdfjs } from './open';
import type { PdfDeps, PdfDocument } from './read';

// pdf.js in the app, loaded at the first PDF. Each document gets a module worker of the app's
// own origin, and its data files come from `PDF_ASSET_BASE`. Set for the strict CSP: no font
// faces, no scripting, no XFA; a page is only drawn to a canvas, one strip at a time.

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
