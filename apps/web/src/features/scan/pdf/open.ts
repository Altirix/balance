import {
  pdfImageRgba,
  pdfTextChars,
  type PdfMatrix,
  type PdfPagePicture,
  type PdfTextItem,
} from '@balance/receipt-reader';
import type { OPS, PageViewport, PDFDocumentProxy, PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import { isRecord } from '../../../workers/owner-message';
import {
  PDF_MAX_CANVAS_PIXELS,
  PDF_MAX_IMAGE_PIXELS,
  PDF_MAX_PAGE_TEXT_ITEMS,
  PDF_STEP_TIMEOUT_MS,
} from './constants';
import { PdfReadError, type PdfDocument, type PdfPageData, type RgbaPicture } from './read';

// The one way the app opens PDF bytes with pdf.js, shared with the eval package so both read a PDF
// the same way. A PDF of 2 kB can ask for a 400 MB picture or millions of drawing steps (review
// IP-1), so every document is bounded: big pictures are not decoded, text items and canvases are
// capped, each call must end within `PDF_STEP_TIMEOUT_MS`, and a document that runs over or is
// aborted has its own worker ended and fails as damaged. Type imports only of pdf.js.

export type PdfjsDocument = PDFDocumentProxy;
export type PdfjsOps = typeof OPS;

interface PdfjsImage {
  readonly width: number;
  readonly height: number;
  readonly kind?: number;
  readonly data?: ArrayLike<number>;
}

function isPdfjsImage(value: unknown): value is PdfjsImage {
  return isRecord(value) && typeof value.width === 'number' && typeof value.height === 'number';
}

function matrixOf(list: readonly unknown[]): PdfMatrix {
  const n = Number.NaN;
  const [a = n, b = n, c = n, d = n, e = n, f = n] = list.map(Number);
  return [a, b, c, d, e, f];
}

interface Painted {
  readonly ref: string | PdfjsImage;
  readonly picture: PdfPagePicture;
}

function multiply(m: readonly number[], n: readonly number[]): number[] {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [na = 1, nb = 0, nc = 0, nd = 1, ne = 0, nf = 0] = n;
  return [
    a * na + c * nb,
    b * na + d * nb,
    a * nc + c * nd,
    b * nc + d * nd,
    a * ne + c * nf + e,
    b * ne + d * nf + f,
  ];
}

type PaintOps = Pick<
  PdfjsOps,
  'save' | 'restore' | 'transform' | 'paintImageXObject' | 'paintInlineImageXObject'
>;

function paintOf(
  fn: number,
  args: readonly unknown[],
  ops: PaintOps,
  ctm: readonly number[],
): Painted | null {
  const ref = args[0];
  const image = isPdfjsImage(ref) ? ref : null;
  const size = fn === ops.paintImageXObject ? args : [null, image?.width, image?.height];
  const pixelWidth = Number(size[1] ?? 0);
  const pixelHeight = Number(size[2] ?? 0);
  if (!(pixelWidth > 0 && pixelHeight > 0)) return null;
  const painted = typeof ref === 'string' ? ref : image;
  if (painted === null) return null;
  const [a = 0, , , d = 0, e = 0, f = 0] = ctm;
  return {
    ref: painted,
    picture: { pixelWidth, pixelHeight, x: e, y: f, width: a, height: d },
  };
}

/** The pictures an operator list paints, the current matrix followed through save, restore, transform. */
export function paintedPictures(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PaintOps,
): Painted[] {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const out: Painted[] = [];
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const raw = argsArray[i];
    const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
    else if (fn === ops.transform) ctm = multiply(ctm, args.map(Number));
    else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject) {
      const painted = paintOf(fn, args, ops, ctm);
      if (painted !== null) out.push(painted);
    }
  }
  return out;
}

function objectOf(page: PDFPageProxy, id: string): Promise<PdfjsImage | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    try {
      store.get(id, (data: unknown) => resolve(isPdfjsImage(data) ? data : null));
    } catch {
      resolve(null);
    }
  });
}

/** Marked content items are left out, and items past `PDF_MAX_PAGE_TEXT_ITEMS` are not read. */
function textItems(items: readonly unknown[]): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  for (const raw of items.slice(0, PDF_MAX_PAGE_TEXT_ITEMS)) {
    if (!isRecord(raw)) continue;
    const item = raw;
    if (typeof item.str !== 'string' || !Array.isArray(item.transform)) continue;
    out.push({
      str: item.str,
      transform: matrixOf(item.transform),
      width: typeof item.width === 'number' ? item.width : 0,
      ...(typeof item.height === 'number' ? { height: item.height } : {}),
      ...(typeof item.dir === 'string' ? { dir: item.dir } : {}),
    });
  }
  return out;
}

export function pdfjsDocument(
  doc: PdfjsDocument,
  ops: PdfjsOps,
  render: (page: PDFPageProxy, view: PageViewport, top: number, height: number) => Promise<Blob>,
): PdfDocument {
  const pages = new Map<number, { page: PDFPageProxy; painted: Painted[] }>();
  const load = async (index: number) => {
    const known = pages.get(index);
    if (known !== undefined) return known;
    const page = await doc.getPage(index + 1);
    const list = await page.getOperatorList();
    const entry = { page, painted: paintedPictures(list.fnArray, list.argsArray, ops) };
    pages.set(index, entry);
    return entry;
  };
  return {
    pageCount: doc.numPages,
    async page(index: number): Promise<PdfPageData> {
      const { page, painted } = await load(index);
      const items = textItems((await page.getTextContent()).items);
      const upright = page.getViewport({ scale: 1, rotation: page.rotate });
      return {
        facts: {
          chars: pdfTextChars(items),
          // The drawn rectangles are in user space: the page box, unturned.
          width: Math.abs((page.view[2] ?? 0) - (page.view[0] ?? 0)),
          height: Math.abs((page.view[3] ?? 0) - (page.view[1] ?? 0)),
          pictures: painted.map((p) => p.picture),
        },
        items,
        rotate: page.rotate,
        viewport: (scale, rotation) => {
          const v =
            scale === 1 && rotation === page.rotate
              ? upright
              : page.getViewport({ scale, rotation });
          return {
            transform: matrixOf(v.transform),
            width: v.width,
            height: v.height,
          };
        },
      };
    },
    async render(index, view) {
      const { page } = await load(index);
      const viewport = page.getViewport({ scale: view.scale, rotation: view.rotation });
      // A page box can be any size: no canvas larger than the cap is made.
      if (!(viewport.width * view.height <= PDF_MAX_CANVAS_PIXELS)) {
        throw new PdfReadError('damaged');
      }
      return render(page, viewport, view.top, view.height);
    },
    async picture(index): Promise<RgbaPicture | null> {
      const { page, painted } = await load(index);
      let best: Painted | null = null;
      for (const p of painted) {
        const area = Math.abs(p.picture.width * p.picture.height);
        if (best === null || area > Math.abs(best.picture.width * best.picture.height)) best = p;
      }
      if (best === null) return null;
      const image = typeof best.ref === 'string' ? await objectOf(page, best.ref) : best.ref;
      if (image === null || image.data === undefined || image.kind === undefined) return null;
      const rgba = pdfImageRgba(image.kind, image.width, image.height, image.data);
      return rgba === null ? null : { rgba, width: image.width, height: image.height };
    },
    async close() {
      for (const { page } of pages.values()) page.cleanup();
      pages.clear();
      // `PDFDocumentProxy` has no `destroy` in pdf.js 6: the loading task ends the document.
      await doc.loadingTask.destroy();
    },
  };
}

type DocumentParams = Parameters<typeof import('pdfjs-dist').getDocument>[0];

export interface PdfjsLibrary {
  getDocument(params: DocumentParams): {
    readonly promise: Promise<PDFDocumentProxy>;
    destroy(): Promise<void>;
  };
  readonly OPS: PdfjsOps;
}

export interface PdfjsSetup {
  readonly pdfjs: PdfjsLibrary;
  readonly assets: string;
  /** None in Node, where pdf.js runs in the same thread. */
  readonly worker?: PDFWorker;
  readonly endWorker?: () => void;
  readonly render: (
    page: PDFPageProxy,
    view: PageViewport,
    top: number,
    height: number,
  ) => Promise<Blob>;
  readonly stepMs?: number;
}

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

/** Runs each call into pdf.js against the time limit and the abort signal; `end` stops it all. */
function stepper(stop: () => void, ms: number, signal: AbortSignal | undefined) {
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    stop();
  };
  const run = <T>(work: () => Promise<T>): Promise<T> => {
    if (ended || signal?.aborted === true) {
      end();
      return Promise.reject(new PdfReadError('damaged'));
    }
    return new Promise<T>((resolve, reject) => {
      const over = () => {
        done();
        end();
        reject(new PdfReadError('damaged'));
      };
      const timer = setTimeout(over, ms);
      signal?.addEventListener('abort', over);
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', over);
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
  };
  return { run, end, ended: () => ended };
}

/** Throws `PdfReadError` for a locked or damaged file, one that runs over its time, or an abort. */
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
  const steps = stepper(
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
      if (steps.ended()) return;
      try {
        await steps.run(() => inner.close());
      } finally {
        steps.end();
      }
    },
  };
}
