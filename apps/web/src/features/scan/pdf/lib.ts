import { canvasPng, rgbaPng, releaseCanvas } from '../canvas';
import {
  pdfjsDocument,
  type PdfjsDocument,
  type PdfjsOps,
  type PdfjsPage,
  type PdfjsViewport,
} from './adapter';
import { PDF_ASSET_BASE } from './constants';
import { PdfReadError, type PdfDeps, type PdfDocument } from './read';

/*
 * pdf.js in the app (02 Architecture 13.6). Loaded with a dynamic import at the first PDF, so
 * the entry chunk does not grow. Its worker is a module worker of the app's own origin, and its
 * data files (standard fonts, character maps, image decoders) come from `PDF_ASSET_BASE` on the
 * same origin, cached on first use like the OCR files. Set for the strict CSP: no font faces
 * (glyphs are drawn as paths), no system fonts, no scripting, no XFA, no text layer or viewer
 * DOM. A page is only ever drawn to a canvas, one strip at a time, and the canvas is let go.
 */

type Pdfjs = typeof import('pdfjs-dist');

let loaded: Promise<Pdfjs> | null = null;
let worker: Worker | null = null;

async function library(): Promise<Pdfjs> {
  loaded ??= import('pdfjs-dist').then((pdfjs) => {
    worker ??= new Worker(new URL('./pdf.worker.ts', import.meta.url), {
      type: 'module',
      name: 'pdfjs',
    });
    pdfjs.GlobalWorkerOptions.workerPort = worker;
    return pdfjs;
  });
  try {
    return await loaded;
  } catch (error) {
    loaded = null;
    throw error;
  }
}

/** Stops the pdf.js worker; the next PDF starts a new one. */
export function stopPdfWorker(): void {
  worker?.terminate();
  worker = null;
  loaded = null;
}

/** Draws rows `top` to `top + height` of a page to a canvas, then to a PNG. */
async function renderStrip(
  page: PdfjsPage,
  viewport: PdfjsViewport,
  top: number,
  height: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(height));
  try {
    const task = (
      page as unknown as {
        render(params: Record<string, unknown>): { promise: Promise<void> };
      }
    ).render({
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

/** Opens a PDF with pdf.js. Throws `PdfReadError` for a locked or damaged file. */
async function openPdf(bytes: Uint8Array): Promise<PdfDocument> {
  const pdfjs = await library();
  const task = pdfjs.getDocument({
    data: bytes,
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    enableXfa: false,
    stopAtErrors: false,
    useWorkerFetch: true,
    standardFontDataUrl: `${PDF_ASSET_BASE}standard_fonts/`,
    cMapUrl: `${PDF_ASSET_BASE}cmaps/`,
    wasmUrl: `${PDF_ASSET_BASE}wasm/`,
    iccUrl: `${PDF_ASSET_BASE}iccs/`,
    verbosity: 0,
  });
  // With no `onPassword`, a PDF that asks for a password fails with `PasswordException`: there
  // is no password prompt. A PDF encrypted with an empty user password opens as any other.
  let doc: PdfjsDocument;
  try {
    doc = (await task.promise) as unknown as PdfjsDocument;
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    throw new PdfReadError(name === 'PasswordException' ? 'locked' : 'damaged');
  }
  return pdfjsDocument(doc, pdfjs.OPS as unknown as PdfjsOps, renderStrip);
}

/** The PDF read of the app. */
export const browserPdf: PdfDeps = { open: openPdf, encode: rgbaPng };
