import {
  pdfImageRgba,
  pdfTextChars,
  type PdfMatrix,
  type PdfPagePicture,
  type PdfTextItem,
} from '@balance/receipt-reader';
import type { OPS, PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { isRecord } from '../../../workers/owner-message';
import { PDF_MAX_CANVAS_PIXELS, PDF_MAX_PAGE_TEXT_ITEMS } from './constants';
import { PdfReadError, type PdfDocument, type PdfPageData } from './read';
import type { RgbaPicture } from './tall';

/*
 * pdf.js behind `PdfDocument`: the text layer, the operator list to find pictures, the decoded
 * pixels of a picture, and rendering one strip. Shared by the app (`lib.ts`) and the eval package
 * (the Node build), so both read a PDF the same way. Type imports only: this file does not load
 * the library.
 */

export type PdfjsDocument = PDFDocumentProxy;
export type PdfjsOps = typeof OPS;

/** A decoded picture as pdf.js gives it. */
interface PdfjsImage {
  readonly width: number;
  readonly height: number;
  readonly kind?: number;
  readonly data?: ArrayLike<number>;
}

/** A decoded picture: a width and a height at least. */
function isPdfjsImage(value: unknown): value is PdfjsImage {
  return isRecord(value) && typeof value.width === 'number' && typeof value.height === 'number';
}

/** The first six numbers of a pdf.js transform as a matrix. */
function matrixOf(list: readonly unknown[]): PdfMatrix {
  const [a, b, c, d, e, f] = list.map(Number);
  return [
    a ?? Number.NaN,
    b ?? Number.NaN,
    c ?? Number.NaN,
    d ?? Number.NaN,
    e ?? Number.NaN,
    f ?? Number.NaN,
  ];
}

/** A picture the operator list paints: its id (or inline data) and where it lands. */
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

/** The picture one paint operator draws under the matrix `ctm`, or null when it draws none. */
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
  // The unit square under the current matrix (no skew in receipts).
  const [a = 0, , , d = 0, e = 0, f = 0] = ctm;
  return {
    ref: painted,
    picture: { pixelWidth, pixelHeight, x: e, y: f, width: a, height: d },
  };
}

/**
 * The pictures an operator list paints, with their drawn rectangle in page points: the current
 * matrix is followed through save, restore and transform.
 */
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

/**
 * Text items with the fields `ocrPageFromTextItems` reads. Marked content items are left out, and
 * items past `PDF_MAX_PAGE_TEXT_ITEMS` are not read.
 */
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

/** A `PdfDocument` over an open pdf.js document. `render` draws one strip to a PNG. */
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
