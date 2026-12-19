import type { PageViewport, PDFDocumentProxy, PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import { isRecord } from '../../../workers/owner-message';
import { pdfjsDocument, type PdfjsOps } from './adapter';
import { PDF_MAX_IMAGE_PIXELS, PDF_MAX_CANVAS_PIXELS, PDF_STEP_TIMEOUT_MS } from './constants';
import { PdfReadError, type PdfDocument } from './read';

/*
 * The one way the app opens PDF bytes with pdf.js: a receipt scan, a bill check, a PDF attachment
 * drawn on its tile (another member's file, drawn with no tap) and a picked attachment. A PDF of
 * 2 kB can ask pdf.js for a 400 MB picture or for millions of drawing steps (review IP-1), so
 * every document is bounded here:
 *   - pictures over `PDF_MAX_IMAGE_PIXELS` are not decoded (`maxImageSize`);
 *   - each call into pdf.js must end within `PDF_STEP_TIMEOUT_MS`, and an abort stops it at once;
 *   - a document that runs over, or is aborted, has its worker ended with all its work and memory,
 *     and fails as damaged. In the app every document has a worker of its own, so one bad file
 *     never holds up another.
 * The text items and the canvas of a page are capped in `adapter.ts`. DOM-free: the library, the
 * worker and the canvas come in, so the Node build of pdf.js runs it in tests.
 */

type DocumentParams = Parameters<typeof import('pdfjs-dist').getDocument>[0];

/** What `openPdfjs` needs of pdf.js: the app's build, or the Node build of the same version. */
export interface PdfjsLibrary {
  getDocument(params: DocumentParams): {
    readonly promise: Promise<PDFDocumentProxy>;
    destroy(): Promise<void>;
  };
  readonly OPS: PdfjsOps;
}

export interface PdfjsSetup {
  readonly pdfjs: PdfjsLibrary;
  /** Folder of the pdf.js data files (fonts, character maps, decoders). */
  readonly assets: string;
  /** The document's own worker; none in Node, where pdf.js runs in the same thread. */
  readonly worker?: PDFWorker;
  /** Ends the worker at once. Called once, when the document is closed or stopped. */
  readonly endWorker?: () => void;
  /** Draws rows `top` to `top + height` of a page to a PNG. */
  readonly render: (
    page: PDFPageProxy,
    view: PageViewport,
    top: number,
    height: number,
  ) => Promise<Blob>;
  /** Time each call may take; `PDF_STEP_TIMEOUT_MS` unless a test sets it. */
  readonly stepMs?: number;
}

/** The `getDocument` options of every PDF: set for the strict CSP and for untrusted files. */
function documentParams(assets: string) {
  return {
    // No font faces (glyphs are drawn as paths), no system fonts, no XFA, no image decoders of
    // the browser: the worker parses, the page only draws.
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    enableXfa: false,
    stopAtErrors: false,
    useWorkerFetch: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    cMapUrl: `${assets}cmaps/`,
    wasmUrl: `${assets}wasm/`,
    iccUrl: `${assets}iccs/`,
    verbosity: 0,
    maxImageSize: PDF_MAX_IMAGE_PIXELS,
    canvasMaxAreaInBytes: PDF_MAX_CANVAS_PIXELS * 4,
  };
}

/** Runs each call into pdf.js against the time limit and the abort signal. */
class Steps {
  private stopped = false;

  constructor(
    private readonly stop: () => void,
    private readonly ms: number,
    private readonly signal: AbortSignal | undefined,
  ) {}

  get ended(): boolean {
    return this.stopped;
  }

  /** Ends the document's worker; once. */
  end(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stop();
  }

  /** The call's result, or `PdfReadError('damaged')` when it runs over or is aborted. */
  run<T>(work: () => Promise<T>): Promise<T> {
    if (this.stopped || this.signal?.aborted === true) {
      this.end();
      return Promise.reject(new PdfReadError('damaged'));
    }
    return new Promise<T>((resolve, reject) => {
      const over = () => {
        done();
        this.end();
        reject(new PdfReadError('damaged'));
      };
      const timer = setTimeout(over, this.ms);
      this.signal?.addEventListener('abort', over);
      const done = () => {
        clearTimeout(timer);
        this.signal?.removeEventListener('abort', over);
      };
      work().then(
        (value) => {
          done();
          resolve(value);
        },
        (error: unknown) => {
          done();
          reject(error instanceof Error ? error : new PdfReadError('damaged'));
        },
      );
    });
  }
}

/**
 * Opens PDF bytes with every bound above. Throws `PdfReadError` for a locked or damaged file, one
 * that runs over its time, or an abort.
 */
export async function openPdfjs(
  setup: PdfjsSetup,
  data: Uint8Array,
  signal?: AbortSignal,
): Promise<PdfDocument> {
  const task = setup.pdfjs.getDocument({
    ...documentParams(setup.assets),
    data,
    ...(setup.worker === undefined ? {} : { worker: setup.worker }),
  });
  const steps = new Steps(
    () => {
      // The worker goes first: a busy worker would never answer the task's own clean up.
      setup.endWorker?.();
      task.destroy().catch(() => undefined);
    },
    setup.stepMs ?? PDF_STEP_TIMEOUT_MS,
    signal,
  );
  // With no `onPassword`, a PDF that asks for a password fails with `PasswordException`: there
  // is no password prompt. A PDF encrypted with an empty user password opens as any other.
  let doc: PDFDocumentProxy;
  try {
    doc = await steps.run(() => task.promise);
  } catch (error) {
    steps.end();
    if (error instanceof PdfReadError) throw error;
    const name = isRecord(error) ? error.name : undefined;
    throw new PdfReadError(name === 'PasswordException' ? 'locked' : 'damaged');
  }
  const inner = pdfjsDocument(doc, setup.pdfjs.OPS, setup.render);
  return {
    pageCount: inner.pageCount,
    page: (index) => steps.run(() => inner.page(index)),
    render: (index, view) => steps.run(() => inner.render(index, view)),
    picture: (index) => steps.run(() => inner.picture(index)),
    async close() {
      if (steps.ended) return;
      try {
        await steps.run(() => inner.close());
      } finally {
        steps.end();
      }
    },
  };
}
