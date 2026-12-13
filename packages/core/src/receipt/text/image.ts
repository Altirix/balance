/*
 * Picture primitives of the on-device receipt reader (D33). Pure: pixels in, pixels out, no
 * DOM, no I/O. The app decodes the photo on a canvas (upright, EXIF applied), gives the RGBA
 * pixels to `prepareReceiptImage` (prepare.ts), and gives the result to the OCR engine.
 *
 * Here: grey; the paper box (white paper is bright in all three channels, a table, hands, and
 * cloth are dark in at least one); light and shade evened out; contrast; scale; a threshold.
 * Every step is linear in the pixels (the small sorts are of 64 values).
 */

import { otsu } from './paper';

/** A grey picture: one byte a pixel, rows top to bottom. */
export interface GreyImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A box in pixels: left and top included, right and bottom excluded. */
export interface PixelBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Options of `prepareReceiptImage`. */
export interface PrepareOptions {
  /**
   * Make the paper straight (`rectifyPaper`): cut out along its edges, turned upright, the far
   * end as wide as the near end, the rows level. Default true. False: the earlier preparation
   * (crop the sides to the paper box, scale, contrast).
   */
  readonly straighten?: boolean;
  /** Crop to the paper (only without `straighten`). Default true. */
  readonly crop?: boolean;
  /**
   * Width of the paper after scaling, in pixels. Default `STRAIGHT_PAPER_WIDTH` (straightened)
   * or `PAPER_WIDTH`. Null: no scaling.
   */
  readonly paperWidth?: number | null;
  /** Stretch the contrast. Default true. */
  readonly contrast?: boolean;
  /**
   * Remove ball pen strokes (straightened only): the blue threshold of `balancedGrey`, or null
   * to keep them. Default null: on the test receipt the pen filter took more print than pen.
   */
  readonly inkBlue?: number | null;
  /** Height of a band for the local row slope (straightened only). Default 360. */
  readonly band?: number;
  /**
   * Grey level (0 to 255) of the threshold after a light blur (straightened only), or null to
   * give the engine grey. Default 170.
   */
  readonly threshold?: number | null;
}

/** The result of `prepareReceiptImage`. */
export interface PreparedReceiptImage {
  readonly image: GreyImage;
  /** The paper box in the input picture, or null when no paper was found (no crop). */
  readonly paper: PixelBox | null;
  /** Scale of the print against the photo (in the middle of the paper when straightened). */
  readonly scale: number;
  /** True when the paper was straightened, false for the earlier preparation. */
  readonly straightened: boolean;
}

/** Weights of red, green, and blue for the grey value, in thousandths. */
const GREY_WEIGHTS = [299, 587, 114] as const;
/**
 * Width of a receipt after scaling. A till roll holds about 40 characters a row: at this width a
 * character is about 30 pixels high, which the engine reads best.
 */
export const PAPER_WIDTH = 1400;
/** Most scaling up and down. */
export const MAX_SCALE = 3;
export const MIN_SCALE = 0.5;
/** The side of a cell of the coarse paper map, in pixels. */
const MAP_CELL = 16;
/** A cell is paper when this share of its pixels... */
const CELL_PERCENTILE = 0.8;
/** The side of a cell of the light and shade map, in pixels. */
const FLAT_CELL = 32;
/** Margin added around the paper, in cells. */
const PAPER_MARGIN_CELLS = 1;
/** The paper must be at least this share of the picture width and height. */
const MIN_PAPER_SHARE = 0.15;

/** Grey from RGBA pixels (the canvas `ImageData` layout). */
export function greyFromRgba(rgba: ArrayLike<number>, width: number, height: number): GreyImage {
  const data = new Uint8Array(width * height);
  const [r, g, b] = GREY_WEIGHTS;
  for (let i = 0, p = 0; p < data.length; i += 4, p += 1) {
    data[p] = Math.round(
      ((rgba[i] ?? 0) * r + (rgba[i + 1] ?? 0) * g + (rgba[i + 2] ?? 0) * b) / 1000,
    );
  }
  return { width, height, data };
}

/**
 * Finds the receipt paper in RGBA pixels. White paper is bright in all three channels; a wooden
 * table, skin, and coloured cloth are dark in at least one. So each cell of a coarse map gets the
 * 80th percentile of the smallest channel of its pixels (the paper between the letters), an Otsu
 * threshold splits paper from the rest, and the largest connected paper area is the receipt.
 * Returns null when no area is large enough.
 */
export function findPaper(rgba: ArrayLike<number>, width: number, height: number): PixelBox | null {
  const cols = Math.floor(width / MAP_CELL);
  const rows = Math.floor(height / MAP_CELL);
  if (cols < 4 || rows < 4) return null;
  const level = paperLevels(rgba, width, cols, rows);
  const threshold = otsu(level);
  const area = largestArea(level, threshold, cols, rows);
  if (area === null) return null;
  const { minX, maxX, minY, maxY } = areaBounds(area.label, area.id, cols);
  if (maxX - minX + 1 < cols * MIN_PAPER_SHARE || maxY - minY + 1 < rows * MIN_PAPER_SHARE) {
    return null;
  }
  const m = PAPER_MARGIN_CELLS;
  // Only the sides are cut: the paper in shade at the top or bottom of a photo is as dark as the
  // table, and a receipt photo has the paper from top to bottom.
  return {
    x0: Math.max(0, (minX - m) * MAP_CELL),
    y0: 0,
    x1: Math.min(width, (maxX + 1 + m) * MAP_CELL),
    y1: height,
  };
}

/** Each cell of the coarse map: the 80th percentile of the smallest channel of its pixels. */
function paperLevels(
  rgba: ArrayLike<number>,
  width: number,
  cols: number,
  rows: number,
): Float64Array {
  const level = new Float64Array(cols * rows);
  const sample: number[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      sample.length = 0;
      for (let y = cy * MAP_CELL; y < (cy + 1) * MAP_CELL; y += 2) {
        for (let x = cx * MAP_CELL; x < (cx + 1) * MAP_CELL; x += 2) {
          const i = (y * width + x) * 4;
          sample.push(Math.min(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0));
        }
      }
      sample.sort((a, b) => a - b);
      level[cy * cols + cx] = sample[Math.floor(sample.length * CELL_PERCENTILE)] ?? 0;
    }
  }
  return level;
}

/** The 4 neighbours of cell `k` in the map, -1 off the edge. */
function neighbours(k: number, cols: number, rows: number): number[] {
  const x = k % cols;
  const y = (k - x) / cols;
  return [
    x > 0 ? k - 1 : -1,
    x < cols - 1 ? k + 1 : -1,
    y > 0 ? k - cols : -1,
    y < rows - 1 ? k + cols : -1,
  ];
}

/**
 * Labels the 4-connected area of paper cells from `start` with `start`. Returns its size in
 * cells.
 */
function fillArea(
  start: number,
  label: Int32Array,
  paper: (k: number) => boolean,
  cols: number,
  rows: number,
): number {
  let size = 0;
  const stack = [start];
  label[start] = start;
  while (stack.length > 0) {
    const k = stack.pop() as number;
    size += 1;
    for (const n of neighbours(k, cols, rows)) {
      if (n < 0 || label[n] !== -1 || !paper(n)) continue;
      label[n] = start;
      stack.push(n);
    }
  }
  return size;
}

/** The largest 4-connected area of paper cells: the label of each cell and the area's id. */
function largestArea(
  level: Float64Array,
  threshold: number,
  cols: number,
  rows: number,
): { label: Int32Array; id: number } | null {
  const label = new Int32Array(cols * rows).fill(-1);
  const paper = (k: number): boolean => (level[k] ?? 0) > threshold;
  let bestLabel = -1;
  let bestSize = 0;
  for (let start = 0; start < label.length; start += 1) {
    if (label[start] !== -1 || !paper(start)) continue;
    const size = fillArea(start, label, paper, cols, rows);
    if (size > bestSize) {
      bestSize = size;
      bestLabel = start;
    }
  }
  return bestLabel < 0 ? null : { label, id: bestLabel };
}

/** The bounds of the cells of one area, in cells. */
function areaBounds(
  label: Int32Array,
  id: number,
  cols: number,
): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = cols;
  let maxX = -1;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = -1;
  for (let k = 0; k < label.length; k += 1) {
    if (label[k] !== id) continue;
    const x = k % cols;
    const y = (k - x) / cols;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Evens out light and shade: each pixel is divided by the brightness of the paper around it
 * (the 90th percentile of a coarse grid of cells, read between the cells bilinearly). Thermal
 * print in a photo lies in shade at one end and in light at the other; after this the paper is
 * white everywhere and the print dark.
 */
export function flattenBackground(image: GreyImage, cell = FLAT_CELL): GreyImage {
  const cols = Math.max(1, Math.ceil(image.width / cell));
  const rows = Math.max(1, Math.ceil(image.height / cell));
  const bg = new Float64Array(cols * rows);
  const sample: number[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      sample.length = 0;
      const yEnd = Math.min(image.height, (cy + 1) * cell);
      const xEnd = Math.min(image.width, (cx + 1) * cell);
      for (let y = cy * cell; y < yEnd; y += 2) {
        for (let x = cx * cell; x < xEnd; x += 2) sample.push(image.data[y * image.width + x] ?? 0);
      }
      sample.sort((a, b) => a - b);
      bg[cy * cols + cx] = Math.max(1, sample[Math.floor(sample.length * 0.9)] ?? 255);
    }
  }
  const data = new Uint8Array(image.data.length);
  for (let y = 0; y < image.height; y += 1) {
    const fy = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < image.width; x += 1) {
      const fx = Math.max(0, Math.min(cols - 1, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const tx = fx - x0;
      const level =
        (bg[y0 * cols + x0] ?? 255) * (1 - tx) * (1 - ty) +
        (bg[y0 * cols + x1] ?? 255) * tx * (1 - ty) +
        (bg[y1 * cols + x0] ?? 255) * (1 - tx) * ty +
        (bg[y1 * cols + x1] ?? 255) * tx * ty;
      const v = image.data[y * image.width + x] ?? 0;
      data[y * image.width + x] = Math.min(255, Math.round((v * 255) / level));
    }
  }
  return { width: image.width, height: image.height, data };
}

/** A part of a grey picture. */
export function cropGrey(image: GreyImage, box: PixelBox): GreyImage {
  const x0 = Math.max(0, Math.min(image.width, Math.floor(box.x0)));
  const y0 = Math.max(0, Math.min(image.height, Math.floor(box.y0)));
  const x1 = Math.max(x0, Math.min(image.width, Math.ceil(box.x1)));
  const y1 = Math.max(y0, Math.min(image.height, Math.ceil(box.y1)));
  const width = x1 - x0;
  const height = y1 - y0;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    data.set(
      image.data.subarray((y0 + y) * image.width + x0, (y0 + y) * image.width + x1),
      y * width,
    );
  }
  return { width, height, data };
}

/** A grey picture scaled by a factor, bilinear. */
export function scaleGrey(image: GreyImage, factor: number): GreyImage {
  if (factor === 1) return image;
  const width = Math.max(1, Math.round(image.width * factor));
  const height = Math.max(1, Math.round(image.height * factor));
  const data = new Uint8Array(width * height);
  const sx = image.width / width;
  const sy = image.height / height;
  for (let y = 0; y < height; y += 1) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(image.height - 1, Math.floor(fy));
    const y1 = Math.min(image.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(image.width - 1, Math.floor(fx));
      const x1 = Math.min(image.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = image.data[y0 * image.width + x0] ?? 0;
      const b = image.data[y0 * image.width + x1] ?? 0;
      const c = image.data[y1 * image.width + x0] ?? 0;
      const d = image.data[y1 * image.width + x1] ?? 0;
      data[y * width + x] = Math.round(
        a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty,
      );
    }
  }
  return { width, height, data };
}

/**
 * Stretches the grey values so the darkest `low` share of the pixels is black and the brightest
 * `1 - high` share is white. Thermal print on a photo is grey on grey: this makes it black on
 * white.
 */
export function stretchContrast(image: GreyImage, low = 0.01, high = 0.9): GreyImage {
  // Pure white is the masked table (or blown-out paper): it does not set the levels.
  const hist = new Array<number>(256).fill(0);
  let total = 0;
  for (const v of image.data) {
    if (v === 255) continue;
    hist[v] = (hist[v] ?? 0) + 1;
    total += 1;
  }
  if (total === 0) return image;
  let lo = 0;
  let hi = 255;
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v] ?? 0;
    if (seen >= total * low) {
      lo = v;
      break;
    }
  }
  seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v] ?? 0;
    if (seen >= total * high) {
      hi = v;
      break;
    }
  }
  if (hi - lo < 16) return image;
  const map = new Uint8Array(256);
  for (let v = 0; v < 256; v += 1) {
    map[v] = Math.max(0, Math.min(255, Math.round(((v - lo) * 255) / (hi - lo))));
  }
  const data = new Uint8Array(image.data.length);
  for (let p = 0; p < data.length; p += 1) data[p] = map[image.data[p] ?? 0] ?? 0;
  return { width: image.width, height: image.height, data };
}

/**
 * A light blur (3 by 3 box) and a threshold: black print on white. The blur closes the gaps
 * between the dots of a thermal print head before the cut, so a letter stays one shape.
 */
export function blurThreshold(image: GreyImage, level: number): GreyImage {
  const { width, height, data } = image;
  const rows = new Uint16Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      rows[row + x] =
        (data[row + Math.max(0, x - 1)] ?? 255) +
        (data[row + x] ?? 255) +
        (data[row + Math.min(width - 1, x + 1)] ?? 255);
    }
  }
  const out = new Uint8Array(width * height);
  const cut = level * 9;
  for (let y = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width;
    const down = Math.min(height - 1, y + 1) * width;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const sum = (rows[up + x] ?? 0) + (rows[row + x] ?? 0) + (rows[down + x] ?? 0);
      out[row + x] = sum < cut ? 0 : 255;
    }
  }
  return { width, height, data: out };
}
