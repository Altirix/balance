import {
  pdfImageRgba,
  pdfTextChars,
  type PdfMatrix,
  type PdfPagePicture,
  type PdfTextItem,
} from '@balance/core';
import type { PdfDocument, PdfPageData, PdfRenderView } from './read';
import type { RgbaPicture } from './tall';

/*
 * The PDF library (pdf.js) behind `PdfDocument` (02 Architecture 13.6). Only the parts the scan
 * uses: the text layer, the operator list to find pictures, the decoded pixels of a picture, and
 * rendering one strip to a canvas. Shared by the app (`lib.ts`, the browser build) and the eval
 * package (the Node build), so both read a PDF the same way. Types are the few fields used, so
 * this file does not load the library.
 */

/** The fields of a pdf.js page viewport that the scan uses. */
export interface PdfjsViewport {
  readonly transform: number[];
  readonly width: number;
  readonly height: number;
}

/** A decoded picture as pdf.js gives it. */
interface PdfjsImage {
  readonly width: number;
  readonly height: number;
  readonly kind?: number;
  readonly data?: ArrayLike<number>;
}

/** The parts of a pdf.js page that the scan uses. */
export interface PdfjsPage {
  readonly view: number[];
  readonly rotate: number;
  getViewport(params: { scale: number; rotation?: number }): PdfjsViewport;
  getTextContent(): Promise<{ items: readonly unknown[] }>;
  getOperatorList(): Promise<{ fnArray: readonly number[]; argsArray: readonly unknown[] }>;
  readonly objs: { get(id: string, callback: (data: unknown) => void): unknown };
  readonly commonObjs: { get(id: string, callback: (data: unknown) => void): unknown };
  cleanup(): boolean | void;
}

/** The parts of a pdf.js document that the scan uses. */
export interface PdfjsDocument {
  readonly numPages: number;
  getPage(n: number): Promise<PdfjsPage>;
  destroy(): Promise<void>;
}

/** Operator codes of pdf.js (`OPS`) that the picture search follows. */
export interface PdfjsOps {
  readonly save: number;
  readonly restore: number;
  readonly transform: number;
  readonly paintImageXObject: number;
  readonly paintInlineImageXObject: number;
}

/** Renders one strip of a page to a PNG, and lets the canvas go. */
export type PdfjsRender = (
  page: PdfjsPage,
  view: PdfjsViewport,
  top: number,
  height: number,
) => Promise<Blob>;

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

/** The picture a paint operator draws under the matrix `ctm`, or null for none. */
function paintedPicture(
  inline: boolean,
  args: readonly unknown[],
  ctm: readonly number[],
): Painted | null {
  const ref = args[0];
  const image = ref as PdfjsImage | null;
  const size = inline ? [null, image?.width, image?.height] : args;
  const pixelWidth = Number(size[1] ?? 0);
  const pixelHeight = Number(size[2] ?? 0);
  if (!(pixelWidth > 0 && pixelHeight > 0)) return null;
  if (typeof ref !== 'string' && (ref === null || typeof ref !== 'object')) return null;
  // The unit square under the current matrix (no skew in receipts).
  const [a = 0, , , d = 0, e = 0, f = 0] = ctm;
  return {
    ref: ref as string | PdfjsImage,
    picture: { pixelWidth, pixelHeight, x: e, y: f, width: a, height: d },
  };
}

/**
 * The pictures an operator list paints, with their drawn rectangle in page points: the current
 * matrix is followed through save, restore and transform. Pure.
 */
export function paintedPictures(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PdfjsOps,
): Painted[] {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const out: Painted[] = [];
  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = (argsArray[i] ?? []) as unknown[];
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
    else if (fn === ops.transform) ctm = multiply(ctm, args as number[]);
    else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject) {
      const painted = paintedPicture(fn !== ops.paintImageXObject, args, ctm);
      if (painted !== null) out.push(painted);
    }
  }
  return out;
}

function objectOf(page: PdfjsPage, id: string): Promise<PdfjsImage | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    try {
      store.get(id, (data) => resolve((data ?? null) as PdfjsImage | null));
    } catch {
      resolve(null);
    }
  });
}

/** Text items with the fields `ocrPageFromTextItems` reads. Marked content items are left out. */
function textItems(items: readonly unknown[]): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  for (const raw of items) {
    const item = raw as {
      str?: unknown;
      transform?: unknown;
      width?: unknown;
      height?: unknown;
      dir?: unknown;
    };
    if (typeof item.str !== 'string' || !Array.isArray(item.transform)) continue;
    out.push({
      str: item.str,
      transform: item.transform.slice(0, 6) as unknown as PdfMatrix,
      width: typeof item.width === 'number' ? item.width : 0,
      ...(typeof item.height === 'number' ? { height: item.height } : {}),
      ...(typeof item.dir === 'string' ? { dir: item.dir } : {}),
    });
  }
  return out;
}

/** A `PdfDocument` over an open pdf.js document. */
export function pdfjsDocument(doc: PdfjsDocument, ops: PdfjsOps, render: PdfjsRender): PdfDocument {
  const pages = new Map<number, { page: PdfjsPage; painted: Painted[] }>();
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
            transform: v.transform.slice(0, 6) as unknown as PdfMatrix,
            width: v.width,
            height: v.height,
          };
        },
      };
    },
    async render(index: number, view: PdfRenderView): Promise<Blob> {
      const { page } = await load(index);
      const viewport = page.getViewport({ scale: view.scale, rotation: view.rotation });
      return render(page, viewport, view.top, view.height);
    },
    async picture(index: number): Promise<RgbaPicture | null> {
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
    async close(): Promise<void> {
      for (const { page } of pages.values()) page.cleanup();
      pages.clear();
      await doc.destroy();
    },
  };
}
