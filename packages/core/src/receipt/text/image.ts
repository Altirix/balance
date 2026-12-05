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
/** A pixel is paper when it is this bright (0 to 255) relative to the brightest... */
const PAPER_SHARE_OF_BRIGHT = 0.72;
/** ...and has at most this colour (largest minus smallest channel). */
const PAPER_MAX_CHROMA = 48;
/** A column or row of the paper has at least this share of paper pixels. */
const PAPER_LINE_SHARE = 0.45;
/** The side of a cell of the coarse paper map, in pixels. */
const MAP_CELL = 8;
/** Margin added around the paper, as a share of its width. */
const PAPER_MARGIN = 0.02;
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

/** The longest run of true values, as [start, end). */
function longestRun(flags: readonly boolean[]): [number, number] | null {
  let best: [number, number] | null = null;
  let start = -1;
  for (let i = 0; i <= flags.length; i += 1) {
    if (i < flags.length && flags[i] === true) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (best === null || i - start > best[1] - best[0]) best = [start, i];
      start = -1;
    }
  }
  return best;
}

/**
 * Finds the receipt paper in RGBA pixels: the widest band of columns, then of rows, where most
 * cells are bright and have little colour. Returns null when no band is large enough.
 */
export function findPaper(rgba: ArrayLike<number>, width: number, height: number): PixelBox | null {
  const cols = Math.floor(width / MAP_CELL);
  const rows = Math.floor(height / MAP_CELL);
  if (cols < 4 || rows < 4) return null;
  // Coarse map: mean brightness and colour of each cell (one pixel sampled in four).
  const bright = new Float64Array(cols * rows);
  const chroma = new Float64Array(cols * rows);
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      let sumB = 0;
      let sumC = 0;
      let n = 0;
      for (let y = cy * MAP_CELL; y < (cy + 1) * MAP_CELL; y += 2) {
        for (let x = cx * MAP_CELL; x < (cx + 1) * MAP_CELL; x += 2) {
          const i = (y * width + x) * 4;
          const r = rgba[i] ?? 0;
          const g = rgba[i + 1] ?? 0;
          const b = rgba[i + 2] ?? 0;
          sumB += Math.max(r, g, b);
          sumC += Math.max(r, g, b) - Math.min(r, g, b);
          n += 1;
        }
      }
      bright[cy * cols + cx] = sumB / n;
      chroma[cy * cols + cx] = sumC / n;
    }
  }
  // The paper level: a high percentile of the brightness of the cells.
  const sorted = Array.from(bright).sort((a, b) => a - b);
  const top = sorted[Math.floor(sorted.length * 0.97)] ?? 255;
  const level = top * PAPER_SHARE_OF_BRIGHT;
  const paper = new Uint8Array(cols * rows);
  for (let k = 0; k < paper.length; k += 1) {
    paper[k] = (bright[k] ?? 0) >= level && (chroma[k] ?? 255) <= PAPER_MAX_CHROMA ? 1 : 0;
  }
  const colShare = (x: number, y0: number, y1: number): number => {
    let n = 0;
    for (let y = y0; y < y1; y += 1) n += paper[y * cols + x] ?? 0;
    return n / Math.max(1, y1 - y0);
  };
  const rowShare = (y: number, x0: number, x1: number): number => {
    let n = 0;
    for (let x = x0; x < x1; x += 1) n += paper[y * cols + x] ?? 0;
    return n / Math.max(1, x1 - x0);
  };
  const xs = longestRun(Array.from({ length: cols }, (_v, x) => colShare(x, 0, rows) >= PAPER_LINE_SHARE / 2));
  if (xs === null) return null;
  const ys = longestRun(
    Array.from({ length: rows }, (_v, y) => rowShare(y, xs[0], xs[1]) >= PAPER_LINE_SHARE),
  );
  if (ys === null) return null;
  // Columns again, inside the rows of the paper.
  const xs2 =
    longestRun(
      Array.from({ length: cols }, (_v, x) => colShare(x, ys[0], ys[1]) >= PAPER_LINE_SHARE),
    ) ?? xs;
  const w = (xs2[1] - xs2[0]) * MAP_CELL;
  const h = (ys[1] - ys[0]) * MAP_CELL;
  if (w < width * MIN_PAPER_SHARE || h < height * MIN_PAPER_SHARE) return null;
  const margin = Math.round(w * PAPER_MARGIN);
  return {
    x0: Math.max(0, xs2[0] * MAP_CELL - margin),
    y0: Math.max(0, ys[0] * MAP_CELL - margin),
    x1: Math.min(width, xs2[1] * MAP_CELL + margin),
    y1: Math.min(height, ys[1] * MAP_CELL + margin),
  };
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
  const hist = new Array<number>(256).fill(0);
  for (const v of image.data) hist[v] = (hist[v] ?? 0) + 1;
  const total = image.data.length;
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
  const data = new Uint8Array(total);
  for (let p = 0; p < total; p += 1) data[p] = map[image.data[p] ?? 0] ?? 0;
  return { width: image.width, height: image.height, data };
}

/**
 * The picture for the reader from the RGBA pixels of an upright photo: grey, cropped to the
 * paper, scaled to `PAPER_WIDTH`, and the contrast stretched.
 */
export function prepareReceiptImage(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: PrepareOptions = {},
): PreparedReceiptImage {
  let image = greyFromRgba(rgba, width, height);
  const paper = options.crop === false ? null : findPaper(rgba, width, height);
  if (paper !== null) image = cropGrey(image, paper);
  const target = options.paperWidth === undefined ? PAPER_WIDTH : options.paperWidth;
  let scale = 1;
  if (target !== null && image.width > 0) {
    scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, target / image.width));
    image = scaleGrey(image, scale);
  }
  if (options.contrast !== false) image = stretchContrast(image);
  return { image, paper, scale };
}
