/*
 * How to read each page of a receipt PDF (04 Algorithms section 3.13), from facts the app takes
 * from the PDF library: how much text the page's text layer has, and the pictures it draws. Pure.
 *
 * - A page with enough text for its area is read from its text layer: exact, no OCR.
 * - A page with little text that is mostly a picture is a scanned page: it is rendered and read
 *   like a photo.
 * - A page with little text and no large picture is read from what text it has.
 * - Some shop apps put one very tall receipt picture into a PDF and slide it across the pages,
 *   each page showing the next part (`paginatedImage`). Rendering page by page would cut rows at
 *   each break, so the one picture is read whole instead, as a tall screenshot.
 */

/** A picture a page draws: its size in pixels and where it lands, in PDF points. */
export interface PdfPagePicture {
  /** The picture's own size in pixels. */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** The drawn rectangle on the page, in points: left, bottom, width and height. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What the app knows of one page before it reads it. */
export interface PdfPageFacts {
  /** Characters other than spaces in the text layer. */
  readonly chars: number;
  /** Size of the page in points. */
  readonly width: number;
  readonly height: number;
  /** The pictures the page draws. */
  readonly pictures: readonly PdfPagePicture[];
}

/** How a page is read. */
export type PdfPageKind = 'text' | 'picture' | 'empty';

/** A text layer needs at least this many characters to be read on its own. */
export const PDF_TEXT_MIN_CHARS = 20;
/** And at least this many characters per square inch of page (72 by 72 points). */
export const PDF_TEXT_MIN_DENSITY = 0.5;
/** A picture that covers this share of the page makes a page with little text a scanned page. */
export const PDF_PICTURE_MIN_SHARE = 0.25;
/** A picture drawn this many page heights tall or more runs over the page: a slid picture. */
const SLID_MIN_PAGES = 1.5;

const POINTS_PER_INCH = 72;

/** The share of the page that a picture covers (clipped to the page). */
export function pictureShare(picture: PdfPagePicture, width: number, height: number): number {
  if (!(width > 0 && height > 0)) return 0;
  const x0 = Math.max(0, Math.min(picture.x, picture.x + picture.width));
  const x1 = Math.min(width, Math.max(picture.x, picture.x + picture.width));
  const y0 = Math.max(0, Math.min(picture.y, picture.y + picture.height));
  const y1 = Math.min(height, Math.max(picture.y, picture.y + picture.height));
  if (x1 <= x0 || y1 <= y0) return 0;
  return ((x1 - x0) * (y1 - y0)) / (width * height);
}

/** How to read one page. */
export function pdfPageKind(page: PdfPageFacts): PdfPageKind {
  const inches = (page.width * page.height) / (POINTS_PER_INCH * POINTS_PER_INCH);
  const dense = inches > 0 && page.chars / inches >= PDF_TEXT_MIN_DENSITY;
  if (page.chars >= PDF_TEXT_MIN_CHARS && dense) return 'text';
  const covered = page.pictures.reduce((n, p) => n + pictureShare(p, page.width, page.height), 0);
  if (covered >= PDF_PICTURE_MIN_SHARE) return 'picture';
  return page.chars > 0 ? 'text' : 'empty';
}

/** The largest picture of a page by drawn area, or null. */
function largest(page: PdfPageFacts): PdfPagePicture | null {
  let best: PdfPagePicture | null = null;
  for (const p of page.pictures) {
    if (best === null || Math.abs(p.width * p.height) > Math.abs(best.width * best.height))
      best = p;
  }
  return best;
}

/**
 * True when the pages show one tall picture slid across them: every page has little text and a
 * largest picture of the same pixel size and the same drawn size, much taller than the page,
 * drawn at a different height on each page. Then the picture is read once, whole.
 */
export function paginatedImage(pages: readonly PdfPageFacts[]): boolean {
  if (pages.length < 2) return false;
  const first = largest(pages[0] as PdfPageFacts);
  if (first === null) return false;
  const tops = new Set<number>();
  for (const page of pages) {
    // Little text: the last page may show only a sliver of the picture.
    if (page.chars >= PDF_TEXT_MIN_CHARS) return false;
    const p = largest(page);
    if (p === null) return false;
    if (p.pixelWidth !== first.pixelWidth || p.pixelHeight !== first.pixelHeight) return false;
    if (Math.abs(p.width - first.width) > 1 || Math.abs(p.height - first.height) > 1) return false;
    if (Math.abs(p.height) < SLID_MIN_PAGES * page.height) return false;
    tops.add(Math.round(p.y));
  }
  return tops.size === pages.length;
}

/** Pixel formats of the PDF library's decoded pictures. */
export const PDF_IMAGE_KIND = { grey1: 1, rgb24: 2, rgba32: 3 } as const;

/**
 * RGBA pixels of a picture as the PDF library decodes it: 1 bit grey (rows padded to bytes),
 * 24 bit RGB, or 32 bit RGBA. Null for another kind or too short data.
 */
export function pdfImageRgba(
  kind: number,
  width: number,
  height: number,
  data: ArrayLike<number>,
): Uint8ClampedArray | null {
  const pixels = width * height;
  if (kind === PDF_IMAGE_KIND.rgba32) {
    if (data.length < pixels * 4) return null;
    const out = new Uint8ClampedArray(pixels * 4);
    for (let i = 0; i < out.length; i += 1) out[i] = data[i] ?? 0;
    return out;
  }
  if (kind === PDF_IMAGE_KIND.rgb24) {
    return data.length < pixels * 3 ? null : fillRgba(pixels, (p, c) => data[p * 3 + c] ?? 0);
  }
  if (kind === PDF_IMAGE_KIND.grey1) {
    const row = Math.ceil(width / 8);
    if (data.length < row * height) return null;
    return fillRgba(pixels, (p) => {
      const x = p % width;
      const y = (p - x) / width;
      return (((data[y * row + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) === 1 ? 255 : 0;
    });
  }
  return null;
}

/** Opaque RGBA pixels from the value of each colour channel (0 to 2) of each pixel. */
function fillRgba(pixels: number, value: (p: number, c: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels * 4);
  for (let p = 0, o = 0; p < pixels; p += 1, o += 4) {
    out[o] = value(p, 0);
    out[o + 1] = value(p, 1);
    out[o + 2] = value(p, 2);
    out[o + 3] = 255;
  }
  return out;
}
