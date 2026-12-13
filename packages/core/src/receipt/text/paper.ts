/*
 * Geometry of a receipt photo (D33): where the paper is, how it lies, and a straight picture of
 * it. Pure: pixels in, pixels out, no DOM, no I/O.
 *
 * A receipt photo is taken by hand: the paper is turned a little, it is nearer the camera at one
 * end than at the other (so the far end is narrower and its print smaller), fingers cover its
 * edges, and a table or a cloth is around it. The steps:
 *
 * 1. `findPaperEdges`: the left and the right edge of the paper as two straight lines. A coarse
 *    map of cells marks the paper (bright in all three colour channels); in each row of cells the
 *    longest run of paper gives two edge points; a robust line fit drops the points that a finger
 *    or a shadow moves.
 * 2. `balancedGrey`: grey, with the light and shade evened out per colour channel, and the strokes
 *    of a ball pen removed. Thermal print is neutral black; ball pen ink is blue: after the white
 *    balance its blue is clearly above its red. Those pixels become paper.
 * 3. `rectifyPaper`: the paper cut out along its two edges and made straight: turned so that its
 *    middle line is upright, and each row stretched so the paper has the same width all along.
 *    Each row is also stretched up and down by the same factor, so the print has one size from
 *    end to end (the projective foreshortening of a tilted photo, to first order).
 * 4. `deskewAngle` and `shearGrey`: the small slope of the printed rows that is left.
 *
 * Every step is linear in the pixels, or close (the sorts are of small cells).
 */

import type { GreyImage } from './image';

/** Otsu threshold of values 0 to 255: the split with the largest between-class variance. */
export function otsu(values: ArrayLike<number>): number {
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

/** A straight edge in a picture: `x = a + b * y`. */
export interface EdgeLine {
  readonly a: number;
  readonly b: number;
}

/** The two edges of the paper and the rows where paper was seen. */
export interface PaperEdges {
  readonly left: EdgeLine;
  readonly right: EdgeLine;
  /** First and last pixel row with paper (included, excluded). */
  readonly y0: number;
  readonly y1: number;
}

/** The side of a cell of the paper map, in pixels. */
const EDGE_CELL = 16;
/** A cell is paper when this share of its pixels is bright in all channels. */
const EDGE_PERCENTILE = 0.8;
/** A run of paper cells may hold this many cells that are not paper (print, a speck). */
const RUN_GAP_CELLS = 1;
/** A row of cells counts when its run is at least this share of the picture width. */
const MIN_RUN_SHARE = 0.12;
/** The paper must be seen on at least this many rows of cells. */
const MIN_EDGE_ROWS = 6;
/** Rounds of the robust line fit. */
const FIT_ROUNDS = 4;
/** Points further than this many robust deviations from the line are dropped. */
const FIT_DEVIATIONS = 2.5;
/** The cell of the light and shade map, in pixels. */
const BALANCE_CELL = 32;
/** The paper colour of a cell is this percentile of each channel. */
const BALANCE_PERCENTILE = 0.9;

/** Least squares line `x = a + b * y` through weighted points. Null when degenerate. */
function fitLine(ys: readonly number[], xs: readonly number[]): EdgeLine | null {
  const n = ys.length;
  if (n < 2) return null;
  let sy = 0;
  let sx = 0;
  for (let i = 0; i < n; i += 1) {
    sy += ys[i] ?? 0;
    sx += xs[i] ?? 0;
  }
  const my = sy / n;
  const mx = sx / n;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const dy = (ys[i] ?? 0) - my;
    syy += dy * dy;
    sxy += dy * ((xs[i] ?? 0) - mx);
  }
  if (syy === 0) return null;
  const b = sxy / syy;
  return { a: mx - b * my, b };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/**
 * A line through points with outliers: least squares, then the points far from the line (more
 * than `FIT_DEVIATIONS` robust deviations, and more than `floor` pixels) are dropped, a few
 * rounds. Exported for the tests.
 */
function robustLine(ys: readonly number[], xs: readonly number[], floor: number): EdgeLine | null {
  let keepY = [...ys];
  let keepX = [...xs];
  let line = fitLine(keepY, keepX);
  for (let round = 0; round < FIT_ROUNDS && line !== null; round += 1) {
    const l: EdgeLine = line;
    const res = keepY.map((y, i) => (keepX[i] ?? 0) - (l.a + l.b * y));
    const mad = median(res.map((r) => Math.abs(r)));
    const limit = Math.max(floor, FIT_DEVIATIONS * 1.4826 * mad);
    const nextY: number[] = [];
    const nextX: number[] = [];
    res.forEach((r, i) => {
      if (Math.abs(r) <= limit) {
        nextY.push(keepY[i] ?? 0);
        nextX.push(keepX[i] ?? 0);
      }
    });
    if (nextY.length === keepY.length || nextY.length < MIN_EDGE_ROWS) break;
    keepY = nextY;
    keepX = nextX;
    line = fitLine(keepY, keepX);
  }
  return line;
}

/**
 * The left and right edges of the receipt paper in RGBA pixels, as two straight lines, or null
 * when no paper is seen. White paper is bright in all three channels; a wooden table, skin and
 * coloured cloth are dark in at least one. Each cell of a coarse map gets the 80th percentile of
 * the smallest channel of its pixels (the paper between the letters), an Otsu threshold splits
 * paper from the rest, and in each row of cells the longest run of paper gives two edge points.
 */
export function findPaperEdges(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): PaperEdges | null {
  const cell = EDGE_CELL;
  const cols = Math.floor(width / cell);
  const rows = Math.floor(height / cell);
  if (cols < 4 || rows < MIN_EDGE_ROWS) return null;
  const level = cellLevels(rgba, width, { cols, rows, cell, percentile: EDGE_PERCENTILE });
  const threshold = otsu(level);
  const ys: number[] = [];
  const lefts: number[] = [];
  const rights: number[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    const run = longestRun((cx) => (level[cy * cols + cx] ?? 0) > threshold, cols);
    if (run === null || run.end - run.start + 1 < cols * MIN_RUN_SHARE) continue;
    ys.push((cy + 0.5) * cell);
    lefts.push(run.start * cell);
    rights.push((run.end + 1) * cell);
  }
  if (ys.length < MIN_EDGE_ROWS) return null;
  const left = robustLine(ys, lefts, cell);
  const right = robustLine(ys, rights, cell);
  if (left === null || right === null) return null;
  // The two lines must leave a paper of some width over the rows seen.
  const y0 = Math.max(0, (ys[0] ?? 0) - cell / 2);
  const y1 = Math.min(height, (ys[ys.length - 1] ?? 0) + cell / 2);
  for (const y of [y0, y1]) {
    if (right.a + right.b * y - (left.a + left.b * y) < width * MIN_RUN_SHARE) return null;
  }
  return { left, right, y0: Math.floor(y0), y1: Math.ceil(y1) };
}

/** A coarse map of square cells over a picture. */
export interface CellGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  /** The percentile of its samples that each cell gets. */
  readonly percentile: number;
}

/**
 * Each cell of a coarse map: the percentile of the smallest channel of its pixels (every second
 * pixel on each axis). White paper is bright in all three channels, so this is the paper between
 * the letters.
 */
export function cellLevels(rgba: ArrayLike<number>, width: number, grid: CellGrid): Float64Array {
  const { cols, rows, cell, percentile } = grid;
  const level = new Float64Array(cols * rows);
  const sample: number[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      sample.length = 0;
      for (let y = cy * cell; y < (cy + 1) * cell; y += 2) {
        for (let x = cx * cell; x < (cx + 1) * cell; x += 2) {
          const i = (y * width + x) * 4;
          sample.push(Math.min(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0));
        }
      }
      sample.sort((a, b) => a - b);
      level[cy * cols + cx] = sample[Math.floor(sample.length * percentile)] ?? 0;
    }
  }
  return level;
}

/**
 * The longest run of paper cells in a row of `cols`, with gaps of up to `RUN_GAP_CELLS` inside
 * it; its first and last cell, or null when the row has no paper.
 */
function longestRun(
  paper: (cx: number) => boolean,
  cols: number,
): { start: number; end: number } | null {
  // A run counts once it is longer than one cell.
  let best = { start: -1, end: -1 };
  let start = -1;
  let lastPaper = -1;
  for (let cx = 0; cx < cols; cx += 1) {
    if (!paper(cx)) continue;
    if (start < 0 || cx - lastPaper > RUN_GAP_CELLS + 1) start = cx;
    lastPaper = cx;
    if (lastPaper - start > best.end - best.start) best = { start, end: lastPaper };
  }
  return best.start < 0 ? null : best;
}

/** Options of `balancedGrey`. */
export interface BalancedGreyOptions {
  /** Remove ball pen strokes (blue). Default true. */
  readonly removeInk?: boolean;
  /** How much bluer than red (after the white balance, 0 to 1) a pen pixel is. */
  readonly inkBlue?: number;
}

/** Default of `BalancedGreyOptions.inkBlue`. */
const INK_BLUE = 0.05;

/** The value of a histogram of `n` samples with `1 - BALANCE_PERCENTILE` of them above it. */
function histogramTop(hist: Uint32Array, n: number): number {
  const above = Math.floor(n * (1 - BALANCE_PERCENTILE));
  let seen = 0;
  let v = 255;
  for (; v > 0; v -= 1) {
    seen += hist[v] ?? 0;
    if (seen > above) break;
  }
  return v;
}

/** The paper colour of each channel on a coarse grid (90th percentile of each cell). */
function paperColour(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  channel: number,
  cell: number,
): { cols: number; rows: number; level: Float64Array } {
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const level = new Float64Array(cols * rows);
  // A histogram per cell: the percentile without a sort.
  const hist = new Uint32Array(256);
  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      hist.fill(0);
      let n = 0;
      const yEnd = Math.min(height, (cy + 1) * cell);
      const xEnd = Math.min(width, (cx + 1) * cell);
      for (let y = cy * cell; y < yEnd; y += 2) {
        for (let x = cx * cell; x < xEnd; x += 2) {
          const v = rgba[(y * width + x) * 4 + channel] ?? 0;
          hist[v] = (hist[v] ?? 0) + 1;
          n += 1;
        }
      }
      level[cy * cols + cx] = Math.max(1, n === 0 ? 255 : histogramTop(hist, n));
    }
  }
  return { cols, rows, level };
}

/** A coarse map read between its cells (bilinear), for each pixel of one row. */
function mapRow(
  map: { cols: number; rows: number; level: Float64Array },
  cell: number,
  y: number,
  width: number,
  out: Float64Array,
): void {
  const { cols, rows, level } = map;
  const fy = Math.max(0, Math.min(rows - 1, (y + 0.5) / cell - 0.5));
  const y0 = Math.floor(fy);
  const y1 = Math.min(rows - 1, y0 + 1);
  const ty = fy - y0;
  for (let x = 0; x < width; x += 1) {
    const fx = Math.max(0, Math.min(cols - 1, (x + 0.5) / cell - 0.5));
    const x0 = Math.floor(fx);
    const x1 = Math.min(cols - 1, x0 + 1);
    const tx = fx - x0;
    out[x] =
      (level[y0 * cols + x0] ?? 255) * (1 - tx) * (1 - ty) +
      (level[y0 * cols + x1] ?? 255) * tx * (1 - ty) +
      (level[y1 * cols + x0] ?? 255) * (1 - tx) * ty +
      (level[y1 * cols + x1] ?? 255) * tx * ty;
  }
}

/**
 * Grey from RGBA pixels with the light and shade evened out per channel (each channel divided by
 * the paper colour around the pixel, so the paper is white everywhere and the print dark), and
 * the strokes of a ball pen removed: a pixel darker than the paper whose blue, after the white
 * balance, is more than `inkBlue` above its red becomes paper. Thermal print is neutral or warm,
 * so it stays.
 */
export function balancedGrey(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  options: BalancedGreyOptions = {},
): GreyImage {
  const cell = BALANCE_CELL;
  const removeInk = options.removeInk !== false;
  const inkBlue = options.inkBlue ?? INK_BLUE;
  const maps = [0, 1, 2].map((c) => paperColour(rgba, width, height, c, cell));
  const rowR = new Float64Array(width);
  const rowG = new Float64Array(width);
  const rowB = new Float64Array(width);
  const data = new Uint8Array(width * height);
  // Blue minus red after the white balance, in hundredths, for the pen search.
  const blue = removeInk ? new Int8Array(width * height) : null;
  for (let y = 0; y < height; y += 1) {
    mapRow(maps[0] as (typeof maps)[number], cell, y, width, rowR);
    mapRow(maps[1] as (typeof maps)[number], cell, y, width, rowG);
    mapRow(maps[2] as (typeof maps)[number], cell, y, width, rowB);
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = Math.min(1, (rgba[i] ?? 0) / (rowR[x] ?? 255));
      const g = Math.min(1, (rgba[i + 1] ?? 0) / (rowG[x] ?? 255));
      const b = Math.min(1, (rgba[i + 2] ?? 0) / (rowB[x] ?? 255));
      data[y * width + x] = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 255);
      if (blue !== null)
        blue[y * width + x] = Math.max(-100, Math.min(100, Math.round((b - r) * 100)));
    }
  }
  if (blue !== null) removePen(data, blue, width, height, inkBlue);
  return { width, height, data };
}

/** Grey at or under this (0 to 255) is print, never pen: thermal print is darker than ink. */
const PRINT_DARK = 70;
/** Grey over this is paper. */
const PAPER_LIGHT = 235;

/**
 * Removes pen strokes in place. A pixel is surely pen when its blue is `inkBlue` above its red;
 * the stroke grows from there into neighbours whose blue is at least half that (the soft edge
 * of the stroke, blurred by the photo's colour compression). Very dark pixels are print and stay.
 * The pen pixels become paper.
 */
function removePen(
  data: Uint8Array,
  blue: Int8Array,
  width: number,
  height: number,
  inkBlue: number,
): void {
  const strong = Math.round(inkBlue * 100);
  const weak = Math.max(1, Math.round(strong / 2));
  const mark = new Uint8Array(width * height);
  const stack: number[] = [];
  for (let k = 0; k < data.length; k += 1) {
    const v = data[k] ?? 255;
    if ((blue[k] ?? 0) > strong && v > PRINT_DARK && v < PAPER_LIGHT) {
      mark[k] = 1;
      stack.push(k);
    }
  }
  const soft = (n: number): boolean => {
    const v = data[n] ?? 255;
    return (blue[n] ?? 0) >= weak && v > PRINT_DARK && v < PAPER_LIGHT;
  };
  while (stack.length > 0) markAround(stack.pop() as number, mark, soft, width, height, stack);
  for (let k = 0; k < data.length; k += 1) if (mark[k] === 1) data[k] = 255;
}

/** Marks the unmarked neighbours of pixel `k` that pass `take`, and puts them on the stack. */
function markAround(
  k: number,
  mark: Uint8Array,
  take: (n: number) => boolean,
  width: number,
  height: number,
  stack: number[],
): void {
  const x = k % width;
  const y = (k - x) / width;
  for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy += 1) {
    for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx += 1) {
      const n = yy * width + xx;
      if (mark[n] === 1 || !take(n)) continue;
      mark[n] = 1;
      stack.push(n);
    }
  }
}

/** Options of `rectifyPaper`. */
export interface RectifyOptions {
  /** Width of the paper in the result, in pixels. */
  readonly width: number;
  /** Share of the paper width cut off at each edge (the dark edge of the paper). Default 0.01. */
  readonly inset?: number;
  /** White border added on each side, in pixels. Default 16. */
  readonly border?: number;
  /** Most pixels in the result. The width is made smaller to stay under it. */
  readonly maxPixels?: number;
  /**
   * How the rows are spaced. 2 (default): a tilted plane, whose rows shrink with the square of
   * its width (the projective foreshortening); 1: rows shrink as the width does.
   */
  readonly power?: 1 | 2;
}

/** The result of `rectifyPaper`. */
export interface RectifiedPaper {
  readonly image: GreyImage;
  /** Scale of the print at the top and at the bottom of the result, against the photo. */
  readonly scaleTop: number;
  readonly scaleBottom: number;
}

/**
 * The paper between its two edges, made straight: the frame is turned so that the middle line
 * of the paper is upright, each row is stretched so the paper has `width` pixels, and the rows
 * are spaced by the same stretch, so the print has the same size from the near end of the paper
 * to the far end. Bilinear. Outside the photo is white.
 */
export function rectifyPaper(
  image: GreyImage,
  edges: PaperEdges,
  options: RectifyOptions,
): RectifiedPaper {
  const inset = options.inset ?? 0.01;
  const border = options.border ?? 16;
  const { left, right, y0, y1 } = edges;
  // Middle line and the turned frame: d runs down the paper, e across it.
  const bm = (left.b + right.b) / 2;
  const am = (left.a + right.a) / 2;
  const norm = Math.hypot(1, bm);
  const dx = bm / norm;
  const dy = 1 / norm;
  const ex = 1 / norm;
  const ey = -bm / norm;
  const ox = am + bm * y0;
  const oy = y0;
  const toFrame = (x: number, y: number): [number, number] => [
    (x - ox) * ex + (y - oy) * ey,
    (x - ox) * dx + (y - oy) * dy,
  ];
  // Each edge in the frame, as p = c + k * q, from its points at y0 and y1.
  const edgeInFrame = (line: EdgeLine): { c: number; k: number } => {
    const [p0, q0] = toFrame(line.a + line.b * y0, y0);
    const [p1, q1] = toFrame(line.a + line.b * y1, y1);
    const k = q1 === q0 ? 0 : (p1 - p0) / (q1 - q0);
    return { c: p0 - k * q0, k };
  };
  const l = edgeInFrame(left);
  const r = edgeInFrame(right);
  const [, qEnd] = toFrame(am + bm * y1, y1);
  const span = Math.max(1, qEnd);
  const w0 = Math.max(1, r.c - l.c);
  const s = r.k - l.k;
  const wAt = (q: number): number => Math.max(1, w0 + s * q);
  let target = Math.max(16, Math.round(options.width));
  // v(q) = K * integral of dq / w(q)^power, with K so that in the middle of the paper the rows
  // are stretched as much as the width; its inverse gives the photo row of each result row.
  const power = options.power ?? 2;
  const wMid = wAt(span / 2);
  const flat = Math.abs(s) < 1e-9;
  const vOf = (q: number, w: number): number => {
    if (flat) return (w * q) / w0;
    if (power === 1) return (w / s) * Math.log(wAt(q) / w0);
    return ((w * wMid) / s) * (1 / w0 - 1 / wAt(q));
  };
  if (options.maxPixels !== undefined) {
    // Pixels grow with the square of the width.
    const pixels = (target + 2 * border) * vOf(span, target);
    if (pixels > options.maxPixels) {
      target = Math.max(16, Math.floor(target * Math.sqrt(options.maxPixels / pixels)));
    }
  }
  const qOf = (v: number): number => {
    if (flat) return (v * w0) / target;
    if (power === 1) return (w0 / s) * (Math.exp((s * v) / target) - 1);
    const inv = 1 / w0 - (v * s) / (target * wMid);
    return inv <= 0 ? span : (1 / inv - w0) / s;
  };
  const outH = Math.max(1, Math.round(vOf(span, target)));
  const outW = target + 2 * border;
  const data = new Uint8Array(outW * outH).fill(255);
  const src = image.data;
  const iw = image.width;
  const ih = image.height;
  for (let v = 0; v < outH; v += 1) {
    const q = qOf(v + 0.5);
    const w = wAt(q);
    const pl = l.c + l.k * q + w * inset;
    const usable = w * (1 - 2 * inset);
    for (let u = 0; u < target; u += 1) {
      const p = pl + ((u + 0.5) / target) * usable;
      const x = ox + p * ex + q * dx - 0.5;
      const y = oy + p * ey + q * dy - 0.5;
      if (x < 0 || y < 0 || x > iw - 1 || y > ih - 1) continue;
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const tx = x - xi;
      const ty = y - yi;
      const x1 = Math.min(iw - 1, xi + 1);
      const y1i = Math.min(ih - 1, yi + 1);
      const a = src[yi * iw + xi] ?? 255;
      const b = src[yi * iw + x1] ?? 255;
      const c = src[y1i * iw + xi] ?? 255;
      const d = src[y1i * iw + x1] ?? 255;
      data[v * outW + border + u] = Math.round(
        a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty,
      );
    }
  }
  return {
    image: { width: outW, height: outH, data },
    scaleTop: target / w0,
    scaleBottom: target / wAt(span),
  };
}

/**
 * The slope of the printed rows (dy/dx, small), by the projection profile: the dark pixels are
 * summed per row after a shear by each candidate slope, and the slope whose row sums vary most
 * (sharp rows of print and clean gaps) wins. Searches `-max..max` in `steps` steps.
 */
export function deskewAngle(image: GreyImage, max = 0.05, steps = 41, dark = 128): number {
  const { xs, ys } = darkPixels(image, dark);
  if (xs.length === 0) return 0;
  let best = 0;
  let bestScore = -1;
  const sums = new Float64Array(image.height + 2 * Math.ceil(max * image.width) + 2);
  const offset = Math.ceil(max * image.width) + 1;
  for (let k = 0; k < steps; k += 1) {
    const slope = steps === 1 ? 0 : -max + (2 * max * k) / (steps - 1);
    sums.fill(0);
    for (let i = 0; i < xs.length; i += 1) {
      const row = Math.round((ys[i] ?? 0) - slope * (xs[i] ?? 0)) + offset;
      sums[row] = (sums[row] ?? 0) + 1;
    }
    let score = 0;
    for (const v of sums) score += v * v;
    const tie = Math.abs(score - bestScore) <= 1e-9;
    if (score > bestScore + 1e-9 || (tie && Math.abs(slope) < Math.abs(best))) {
      bestScore = score;
      best = slope;
    }
  }
  return best;
}

/** The dark pixels of every second column, x from the middle. */
function darkPixels(image: GreyImage, dark: number): { xs: number[]; ys: number[] } {
  const { width, height, data } = image;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 2) {
      if ((data[y * width + x] ?? 255) < dark) {
        xs.push(x - width / 2);
        ys.push(y);
      }
    }
  }
  return { xs, ys };
}

/** Moves each column up by `slope * (x - width / 2)` pixels (undoes a row slope). White fill. */
export function shearGrey(image: GreyImage, slope: number): GreyImage {
  if (slope === 0) return image;
  const { width, height, data } = image;
  const out = new Uint8Array(width * height).fill(255);
  for (let x = 0; x < width; x += 1) {
    const shift = slope * (x - width / 2);
    const base = Math.floor(shift);
    const t = shift - base;
    for (let y = 0; y < height; y += 1) {
      const sy = y + base;
      const a = sy >= 0 && sy < height ? (data[sy * width + x] ?? 255) : 255;
      const b = sy + 1 >= 0 && sy + 1 < height ? (data[(sy + 1) * width + x] ?? 255) : 255;
      out[y * width + x] = Math.round(a * (1 - t) + b * t);
    }
  }
  return { width, height, data: out };
}

/** Height of a band for the local row slope, in text-free terms: pixels of the result. */
const BAND = 240;

/**
 * The slope of the printed rows in each band of rows (`band` pixels high, half overlapping),
 * as one slope for each pixel row, read between the band middles. A receipt that bends or a
 * photo that is not flat has rows that slope differently at the top and at the bottom.
 */
export function rowSlopes(image: GreyImage, band = BAND, max = 0.06): Float64Array {
  const { width, height } = image;
  const slopes = new Float64Array(height);
  if (height <= band) {
    slopes.fill(deskewAngle(image, max, 49));
    return slopes;
  }
  const step = Math.max(1, Math.floor(band / 2));
  const mids: number[] = [];
  const values: number[] = [];
  for (let y0 = 0; y0 + band <= height || mids.length === 0; y0 += step) {
    const y1 = Math.min(height, y0 + band);
    const part: GreyImage = {
      width,
      height: y1 - y0,
      data: image.data.subarray(y0 * width, y1 * width),
    };
    mids.push((y0 + y1) / 2);
    values.push(deskewAngle(part, max, 49));
    if (y1 === height) break;
  }
  // A band with little print gives a poor slope: each slope is the median of it and its
  // neighbours.
  const smooth = values.map((_v, i) =>
    median(values.slice(Math.max(0, i - 1), Math.min(values.length, i + 2))),
  );
  for (let y = 0; y < height; y += 1) {
    let k = 0;
    while (k + 1 < mids.length && (mids[k + 1] ?? 0) < y) k += 1;
    const ya = mids[k] ?? 0;
    const yb = mids[k + 1];
    const a = smooth[k] ?? 0;
    if (yb === undefined || y <= ya) {
      slopes[y] = a;
      continue;
    }
    const t = Math.min(1, (y - ya) / (yb - ya));
    slopes[y] = a * (1 - t) + (smooth[k + 1] ?? a) * t;
  }
  return slopes;
}

/** Undoes a row slope that changes from row to row (`slopes` has one per row). White fill. */
export function shearRows(image: GreyImage, slopes: ArrayLike<number>): GreyImage {
  const { width, height, data } = image;
  const out = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y += 1) {
    const slope = slopes[y] ?? 0;
    for (let x = 0; x < width; x += 1) {
      const sy = y + slope * (x - width / 2);
      const base = Math.floor(sy);
      const t = sy - base;
      const a = base >= 0 && base < height ? (data[base * width + x] ?? 255) : 255;
      const b = base + 1 >= 0 && base + 1 < height ? (data[(base + 1) * width + x] ?? 255) : 255;
      out[y * width + x] = Math.round(a * (1 - t) + b * t);
    }
  }
  return { width, height, data: out };
}
