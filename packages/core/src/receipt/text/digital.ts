import { scaleGrey, type GreyImage } from './image';

/*
 * Receipts that were never paper (04 Algorithms section 3.13): a screenshot of a shop app's
 * receipt, the picture inside a PDF, or a rendered PDF page. They need no paper search, no
 * straightening, no pen removal and no row levelling, and those steps can hurt them (a white
 * app screen has no paper edge; levelling bends straight rows). Such a picture is told by its
 * background: a large share of pixels that are white (253 to 255 in each channel), and almost
 * no pixels that are nearly white (235 to 252). A camera photo of white paper is never white
 * over large areas: sensor noise, shade and compression spread it over many near values.
 * Anything else, a dark mode app screen included, fails safe to the photo path.
 *
 * Pure.
 */

/** Share of sampled pixels that must be white (or fully transparent). */
export const DIGITAL_WHITE_SHARE = 0.45;
/** Most share of sampled pixels that may be nearly white. */
export const DIGITAL_NEAR_WHITE_SHARE = 0.03;
/** Fewest pixels sampled for the test; a smaller picture is not judged digital. */
const DIGITAL_MIN_SAMPLES = 2_000;
/** Most pixels sampled (on a grid), so the test stays cheap on a tall screenshot. */
const DIGITAL_MAX_SAMPLES = 60_000;
/** Lowest channel value that counts as nearly white. */
const NEAR_WHITE = 235;
/**
 * Lowest channel value that counts as white. Screens and screenshot tools leave pixels one step
 * off white (254) in spread patterns; a camera's paper is never that flat.
 */
const WHITE = 253;

/** True when the RGBA picture looks born digital: a screenshot or a rendered document. */
export function looksDigital(rgba: ArrayLike<number>, width: number, height: number): boolean {
  const pixels = width * height;
  if (width <= 0 || height <= 0 || rgba.length < pixels * 4) return false;
  const step = Math.max(1, Math.floor(Math.sqrt(pixels / DIGITAL_MAX_SAMPLES)));
  let samples = 0;
  let white = 0;
  let near = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] ?? 255;
      samples += 1;
      if (a === 0) {
        white += 1;
        continue;
      }
      const r = rgba[i] ?? 0;
      const g = rgba[i + 1] ?? 0;
      const b = rgba[i + 2] ?? 0;
      const low = Math.min(r, g, b);
      if (low >= WHITE && a === 255) white += 1;
      else if (low >= NEAR_WHITE) near += 1;
    }
  }
  if (samples < DIGITAL_MIN_SAMPLES) return false;
  return white >= DIGITAL_WHITE_SHARE * samples && near <= DIGITAL_NEAR_WHITE_SHARE * samples;
}

/** Grey weights of red, green and blue, in thousandths (as `greyFromRgba`). */
const WEIGHTS = [299, 587, 114] as const;

/**
 * The grey picture of a digital receipt for the reader: transparent pixels on white (a PDF image
 * with a soft mask, a screenshot with an alpha channel), then scaled to `width` pixels wide when
 * that is wider (small print grows to the size the reader reads best) or narrower.
 */
export function digitalGrey(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  targetWidth: number | null,
): GreyImage {
  const data = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < data.length; p += 1, i += 4) {
    const a = (rgba[i + 3] ?? 255) / 255;
    const v =
      ((rgba[i] ?? 0) * WEIGHTS[0] +
        (rgba[i + 1] ?? 0) * WEIGHTS[1] +
        (rgba[i + 2] ?? 0) * WEIGHTS[2]) /
      1000;
    data[p] = Math.round(v * a + 255 * (1 - a));
  }
  const grey: GreyImage = { width, height, data };
  if (targetWidth === null || width <= 0) return grey;
  return scaleGrey(grey, targetWidth / width);
}

/** One strip of a tall picture: rows `y0` (included) to `y1` (excluded). */
export interface TallStrip {
  readonly y0: number;
  readonly y1: number;
}

/** Options of `tallStrips`. */
export interface TallStripOptions {
  /** Most height over width of one strip. */
  readonly maxAspect: number;
  /** Share of a strip that the next one shows again. */
  readonly overlap: number;
}

/**
 * Overlapping strips of a tall picture, top to bottom, each at most `maxAspect` widths tall, as
 * several photos of a long receipt would be: the page merge finds the overlaps. A picture that
 * fits in one strip gives one strip.
 */
export function tallStrips(width: number, height: number, options: TallStripOptions): TallStrip[] {
  if (width <= 0 || height <= 0) return [];
  const tall = Math.max(1, Math.floor(width * options.maxAspect));
  if (height <= tall) return [{ y0: 0, y1: height }];
  const advance = Math.max(1, Math.floor(tall * (1 - Math.min(0.9, Math.max(0, options.overlap)))));
  const strips: TallStrip[] = [];
  for (let y0 = 0; ; y0 += advance) {
    const y1 = Math.min(height, y0 + tall);
    strips.push({ y0: y1 - y0 < tall ? Math.max(0, y1 - tall) : y0, y1 });
    if (y1 >= height) break;
  }
  return strips;
}

/** Most spread of grey values in a row that still counts as a blank row. */
const BLANK_ROW_SPREAD = 10;

/**
 * Strips of a tall picture that follow one another with no overlap, each at most `maxHeight`
 * rows: every cut is made where `blank(y)` holds, in the middle of the blank band nearest the
 * strip's end, so no printed row is cut. Only when the lower half of a strip has no blank row is
 * it cut at `maxHeight` (the page join repairs a row cut that way, `stackReceiptPages`).
 */
export function gapStrips(
  height: number,
  maxHeight: number,
  blank: (y: number) => boolean,
): TallStrip[] {
  if (height <= 0) return [];
  const most = Math.max(2, Math.floor(maxHeight));
  const strips: TallStrip[] = [];
  let y0 = 0;
  while (height - y0 > most) {
    const end = y0 + most;
    let cut = end;
    // The blank band nearest the end, in the lower half of the strip.
    for (let y = end - 1; y > y0 + Math.floor(most / 2); y -= 1) {
      if (!blank(y)) continue;
      let top = y;
      while (top - 1 > y0 && blank(top - 1)) top -= 1;
      cut = Math.floor((top + y + 1) / 2);
      break;
    }
    strips.push({ y0, y1: cut });
    y0 = cut;
  }
  strips.push({ y0, y1: height });
  return strips;
}

/** Most rows sampled for the usual value of each column. */
const BACKGROUND_SAMPLE_ROWS = 4_000;

/**
 * The value that each column holds in most rows: white on a plain screen, and the colour of a
 * frame or a side band where the picture has one (a line down each side of an app's receipt).
 */
function columnBackground(grey: GreyImage): Uint8Array {
  const { width, height, data } = grey;
  const out = new Uint8Array(width).fill(255);
  if (width <= 0 || height <= 0) return out;
  const step = Math.max(1, Math.floor(height / BACKGROUND_SAMPLE_ROWS));
  const counts = new Uint32Array(256);
  for (let x = 0; x < width; x += 1) {
    counts.fill(0);
    for (let y = 0; y < height; y += step) {
      const v = data[y * width + x] ?? 255;
      counts[v] = (counts[v] ?? 0) + 1;
    }
    let best = 255;
    for (let v = 0; v < 256; v += 1) if ((counts[v] ?? 0) > (counts[best] ?? 0)) best = v;
    out[x] = best;
  }
  return out;
}

/**
 * `gapStrips` of a grey picture. A row is blank when its values spread little (one colour), or
 * when each pixel is close to the usual value of its column: a frame line down the side of the
 * picture is in every row, so it must not make every row look printed.
 */
export function blankStrips(grey: GreyImage, maxHeight: number): TallStrip[] {
  const { width, data } = grey;
  let usual: Uint8Array | null = null;
  const blank = (y: number): boolean => {
    let lo = 255;
    let hi = 0;
    let plain = true;
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      const v = data[i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      if (hi - lo > BLANK_ROW_SPREAD) {
        plain = false;
        break;
      }
    }
    if (plain) return true;
    usual ??= columnBackground(grey);
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      if (Math.abs((data[i] ?? 0) - (usual[x] ?? 255)) > BLANK_ROW_SPREAD) return false;
    }
    return true;
  };
  return gapStrips(grey.height, maxHeight, blank);
}

/** `gapStrips` of a page whose line boxes are known: a row no box covers is blank. */
export function boxStrips(
  height: number,
  boxes: readonly { readonly y0: number; readonly y1: number }[],
  maxHeight: number,
): TallStrip[] {
  const covered = new Uint8Array(Math.max(0, Math.ceil(height)));
  for (const b of boxes) {
    const from = Math.max(0, Math.floor(Math.min(b.y0, b.y1)));
    const to = Math.min(covered.length, Math.ceil(Math.max(b.y0, b.y1)));
    for (let y = from; y < to; y += 1) covered[y] = 1;
  }
  return gapStrips(covered.length, maxHeight, (y) => covered[y] === 0);
}
