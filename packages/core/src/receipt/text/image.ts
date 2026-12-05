/*
 * Picture preparation for the on-device receipt reader (D33). Pure: pixels in, pixels out, no
 * DOM, no I/O. The app decodes the photo on a canvas (upright, EXIF applied), gives the RGBA
 * pixels here, and gives the result to the OCR engine.
 *
 * Steps: grey; crop to the paper (a receipt is bright and has little colour, the table, the
 * hands, and the wall behind it have more); scale so the text has the height the engine reads
 * best; and stretch the contrast. Every step is linear in the pixels.
 */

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
  /** Crop to the paper. Default true. */
  readonly crop?: boolean;
  /** Width of the paper after scaling, in pixels. Default `PAPER_WIDTH`. Null: no scaling. */
  readonly paperWidth?: number | null;
  /** Stretch the contrast. Default true. */
  readonly contrast?: boolean;
}

/** The result of `prepareReceiptImage`. */
export interface PreparedReceiptImage {
  readonly image: GreyImage;
  /** The paper box in the input picture, or null when no paper was found (no crop). */
  readonly paper: PixelBox | null;
  readonly scale: number;
}

/** Weights of red, green, and blue for the grey value, in thousandths. */
const GREY_WEIGHTS = [299, 587, 114] as const;
/**
 * Width of a receipt after scaling. A till roll holds about 40 characters a row: at this width a
 * character is about 30 pixels high, which the engine reads best.
 */
export const PAPER_WIDTH = 1400;
/** Most scaling up and down. */
const MAX_SCALE = 3;
const MIN_SCALE = 0.5;
/** The side of a cell of the coarse paper map, in pixels. */
const MAP_CELL = 16;
/** A cell is paper when this share of its pixels... */
const CELL_PERCENTILE = 0.8;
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

/** The paper found in a photo. */
export interface PaperRegion {
  /** Bounding box of the paper. */
  readonly box: PixelBox;
  /**
   * For each band of `cell` rows from the top of the picture, the left and right edge of the
   * paper in it (pixels), or null when the band has no paper. Outside it is the table.
   */
  readonly rows: readonly (readonly [number, number] | null)[];
  readonly cell: number;
}

/** Otsu threshold of values 0 to 255. */
function otsu(values: ArrayLike<number>): number {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < values.length; i += 1) {
    const v = Math.max(0, Math.min(255, Math.round(values[i] ?? 0)));
    hist[v] = (hist[v] ?? 0) + 1;
  }
  const total = values.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v += 1) sumAll += v * (hist[v] ?? 0);
  let wB = 0;
  let sumB = 0;
  let best = -1;
  let threshold = 128;
  for (let v = 0; v < 256; v += 1) {
    wB += hist[v] ?? 0;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += v * (hist[v] ?? 0);
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = v;
    }
  }
  return threshold;
}

/**
 * Finds the receipt paper in RGBA pixels. White paper is bright in all three channels; a wooden
 * table, skin, and coloured cloth are dark in at least one. So each cell of a coarse map gets the
 * 80th percentile of the smallest channel of its pixels (the paper between the letters), an Otsu
 * threshold splits paper from the rest, and the largest connected paper area is the receipt.
 * Returns null when no area is large enough.
 */
export function findPaper(rgba: ArrayLike<number>, width: number, height: number): PaperRegion | null {
  const cols = Math.floor(width / MAP_CELL);
  const rows = Math.floor(height / MAP_CELL);
  if (cols < 4 || rows < 4) return null;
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
  const threshold = otsu(level);
  // Largest 4-connected area of paper cells.
  const label = new Int32Array(cols * rows).fill(-1);
  let bestLabel = -1;
  let bestSize = 0;
  const stack: number[] = [];
  for (let start = 0; start < label.length; start += 1) {
    if (label[start] !== -1 || (level[start] ?? 0) <= threshold) continue;
    let size = 0;
    stack.push(start);
    label[start] = start;
    while (stack.length > 0) {
      const k = stack.pop() as number;
      size += 1;
      const x = k % cols;
      const y = (k - x) / cols;
      const next = [
        x > 0 ? k - 1 : -1,
        x < cols - 1 ? k + 1 : -1,
        y > 0 ? k - cols : -1,
        y < rows - 1 ? k + cols : -1,
      ];
      for (const n of next) {
        if (n < 0 || label[n] !== -1 || (level[n] ?? 0) <= threshold) continue;
        label[n] = start;
        stack.push(n);
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestLabel = start;
    }
  }
  if (bestLabel < 0) return null;
  let minX = cols;
  let maxX = -1;
  let minY = rows;
  let maxY = -1;
  const spans: ([number, number] | null)[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    let lo = cols;
    let hi = -1;
    for (let cx = 0; cx < cols; cx += 1) {
      if (label[cy * cols + cx] !== bestLabel) continue;
      if (cx < lo) lo = cx;
      if (cx > hi) hi = cx;
    }
    if (hi < 0) {
      spans.push(null);
      continue;
    }
    spans.push([lo, hi]);
    minX = Math.min(minX, lo);
    maxX = Math.max(maxX, hi);
    minY = Math.min(minY, cy);
    maxY = Math.max(maxY, cy);
  }
  if ((maxX - minX + 1) < cols * MIN_PAPER_SHARE || (maxY - minY + 1) < rows * MIN_PAPER_SHARE) {
    return null;
  }
  const m = PAPER_MARGIN_CELLS;
  // Edges of each band, widened by the margin and by the bands above and below (a tilted
  // receipt), in pixels.
  const rowsPx = spans.map((span, cy) => {
    let lo = span?.[0] ?? cols;
    let hi = span?.[1] ?? -1;
    for (const near of [spans[cy - 1], spans[cy + 1]]) {
      if (near === null || near === undefined) continue;
      lo = Math.min(lo, near[0]);
      hi = Math.max(hi, near[1]);
    }
    if (hi < 0) return null;
    return [Math.max(0, (lo - m) * MAP_CELL), Math.min(width, (hi + 1 + m) * MAP_CELL)] as const;
  });
  return {
    box: {
      x0: Math.max(0, (minX - m) * MAP_CELL),
      y0: Math.max(0, (minY - m) * MAP_CELL),
      x1: Math.min(width, (maxX + 1 + m) * MAP_CELL),
      y1: Math.min(height, (maxY + 1 + m) * MAP_CELL),
    },
    rows: rowsPx,
    cell: MAP_CELL,
  };
}

/** Makes everything outside the paper white, so the table and hands give no words. */
export function maskOutsidePaper(image: GreyImage, paper: PaperRegion): GreyImage {
  const data = new Uint8Array(image.data);
  for (let y = 0; y < image.height; y += 1) {
    const span = paper.rows[Math.floor(y / paper.cell)] ?? null;
    const lo = span === null ? image.width : span[0];
    const hi = span === null ? image.width : span[1];
    const row = y * image.width;
    if (span === null) {
      data.fill(255, row, row + image.width);
      continue;
    }
    data.fill(255, row, row + Math.min(lo, image.width));
    if (hi < image.width) data.fill(255, row + hi, row + image.width);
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
    data.set(image.data.subarray((y0 + y) * image.width + x0, (y0 + y) * image.width + x1), y * width);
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
 * The picture for the reader from the RGBA pixels of an upright photo: grey, the table around
 * the paper made white, cropped to the paper, scaled to `PAPER_WIDTH`, and the contrast
 * stretched.
 */
export function prepareReceiptImage(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: PrepareOptions = {},
): PreparedReceiptImage {
  let image = greyFromRgba(rgba, width, height);
  const paper = options.crop === false ? null : findPaper(rgba, width, height);
  if (paper !== null) {
    // Stretch first, on the paper only, so the table does not set the levels.
    image = maskOutsidePaper(image, paper);
    image = cropGrey(image, paper.box);
  }
  if (options.contrast !== false) image = stretchContrast(image);
  const target = options.paperWidth === undefined ? PAPER_WIDTH : options.paperWidth;
  let scale = 1;
  if (target !== null && image.width > 0) {
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, target / image.width));
    image = scaleGrey(image, scale);
  }
  return { image, paper: paper?.box ?? null, scale };
}
