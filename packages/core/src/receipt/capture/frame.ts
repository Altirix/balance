/*
 * What the guided receipt camera sees in one small camera picture (02 Architecture 13.3). Pure:
 * typed arrays in, plain numbers out, no DOM, no clock. The app draws the live video into a small
 * canvas about `ANALYSIS_WIDTH` pixels wide, a few times a second, and hands the RGBA pixels here.
 *
 * The paper is found with `findPaperEdges` of the reader (paper.ts): the same coarse map of
 * bright cells and the same robust line fit, so the camera and the reader agree on where the
 * paper is. From the two edges come the fill (how much of the width the paper takes), the
 * keystone (the paper wider at one end: the phone is tilted), and the skew (the paper turned).
 * The rest is cheap statistics: the variance of the Laplacian for sharpness, a tiny grey picture
 * compared between looks for motion, and a map of cells for light, glare, and fingers.
 */

import type { GreyImage } from '../text/image';
import { findPaperEdges, type EdgeLine, type PaperEdges } from '../text/paper';
import type { CaptureConfig } from './config';

/** RGBA pixels of one picture, rows top to bottom (the canvas `ImageData` layout). */
export interface RgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** A point as a share of the picture width and height (0 to 1), for an overlay of any size. */
export interface SharePoint {
  readonly x: number;
  readonly y: number;
}

/** Where the paper lies in a picture, and how. */
export interface PaperView {
  /** Top left, top right, bottom right, bottom left, as shares of the picture. */
  readonly corners: readonly [SharePoint, SharePoint, SharePoint, SharePoint];
  /** The two edges in pixels of the picture. */
  readonly edges: PaperEdges;
  /** Width of the paper in the middle of the rows seen, as a share of the picture width. */
  readonly fill: number;
  /** True when an edge of the paper is at a side of the picture (the paper may go on past it). */
  readonly touchesSides: boolean;
  /** How much wider the paper is at one end than at the other, as a share of its mean width. */
  readonly keystone: number;
  /** Angle in degrees of the middle line of the paper against the vertical. */
  readonly skewDegrees: number;
}

/** Light, glare, and cover of a picture. */
export interface Exposure {
  /** Grey level (0 to 255) that a tenth of the picture is brighter than. */
  readonly brightness: number;
  /** Grey level of the paper (the median of its cells), or null with no paper. */
  readonly paperLevel: number | null;
  /** Share of the paper in glare spots (0 to 1). */
  readonly glare: number;
  /** Share of the paper covered by something that is not paper (0 to 1). */
  readonly cover: number;
}

/** Weights of red, green, and blue for the grey value, in thousandths (as image.ts). */
const R = 299;
const G = 587;
const B = 114;

/** Grey of RGBA pixels into `out` (reused when it has the right length). */
export function greyInto(frame: RgbaFrame, out?: Uint8Array): GreyImage {
  const n = frame.width * frame.height;
  const data = out !== undefined && out.length === n ? out : new Uint8Array(n);
  const rgba = frame.data;
  for (let i = 0, p = 0; p < n; i += 4, p += 1) {
    data[p] = ((rgba[i] ?? 0) * R + (rgba[i + 1] ?? 0) * G + (rgba[i + 2] ?? 0) * B + 500) / 1000;
  }
  return { width: frame.width, height: frame.height, data };
}

/** x of an edge line at row y. */
export const edgeAt = (line: EdgeLine, y: number): number => line.a + line.b * y;

/**
 * The paper in a picture and how it lies, or null when no paper is seen. The keystone is
 * measured over the rows where paper was seen, so a short piece of paper gives a smaller number.
 */
export function paperView(frame: RgbaFrame, config: CaptureConfig): PaperView | null {
  const { width, height } = frame;
  const edges = findPaperEdges(frame.data, width, height);
  if (edges === null) return null;
  const { left, right, y0, y1 } = edges;
  const top = Math.max(0, y0);
  const bottom = Math.min(height - 1, Math.max(top, y1 - 1));
  const widthTop = edgeAt(right, top) - edgeAt(left, top);
  const widthBottom = edgeAt(right, bottom) - edgeAt(left, bottom);
  const mid = (top + bottom) / 2;
  const widthMid = edgeAt(right, mid) - edgeAt(left, mid);
  const mean = (widthTop + widthBottom) / 2;
  const span = Math.max(1, bottom - top);
  // The keystone over the rows seen, made per picture height so a short piece is not favoured.
  const keystone = mean > 0 ? (Math.abs(widthTop - widthBottom) / mean) * (height / span) : 0;
  const skewDegrees = (Math.atan((left.b + right.b) / 2) * 180) / Math.PI;
  const margin = config.sideMargin * width;
  const touchesSides =
    Math.min(edgeAt(left, top), edgeAt(left, bottom)) <= margin ||
    Math.max(edgeAt(right, top), edgeAt(right, bottom)) >= width - margin;
  const share = (x: number, y: number): SharePoint => ({
    x: Math.max(0, Math.min(1, x / width)),
    y: Math.max(0, Math.min(1, y / height)),
  });
  return {
    corners: [
      share(edgeAt(left, top), top),
      share(edgeAt(right, top), top),
      share(edgeAt(right, bottom + 1), bottom + 1),
      share(edgeAt(left, bottom + 1), bottom + 1),
    ],
    edges,
    fill: Math.max(0, widthMid / width),
    touchesSides,
    keystone,
    skewDegrees,
  };
}

/**
 * Sharpness of a grey picture: the variance of its Laplacian divided by the variance of its grey
 * values, so dim light does not read as blur. Null when the picture has too little contrast to
 * judge (blank paper), which the guidance takes as sharp.
 */
export function sharpness(grey: GreyImage, config: CaptureConfig): number | null {
  const { width, height, data } = grey;
  if (width < 3 || height < 3) return null;
  let sum = 0;
  let sum2 = 0;
  let lapSum = 0;
  let lapSum2 = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const c = data[row + x] ?? 0;
      const lap =
        4 * c -
        (data[row + x - 1] ?? 0) -
        (data[row + x + 1] ?? 0) -
        (data[row - width + x] ?? 0) -
        (data[row + width + x] ?? 0);
      sum += c;
      sum2 += c * c;
      lapSum += lap;
      lapSum2 += lap * lap;
      n += 1;
    }
  }
  const mean = sum / n;
  const variance = sum2 / n - mean * mean;
  if (variance < config.sharpnessMinContrast) return null;
  const lapMean = lapSum / n;
  return (lapSum2 / n - lapMean * lapMean) / variance;
}

/**
 * A tiny grey picture (`thumbWidth` wide, block means) for the motion check, into `out` when it
 * has the right length.
 */
export function motionThumb(grey: GreyImage, thumbWidth: number, out?: Float32Array): Float32Array {
  const block = Math.max(1, Math.floor(grey.width / thumbWidth));
  const cols = Math.max(1, Math.floor(grey.width / block));
  const rows = Math.max(1, Math.floor(grey.height / block));
  const thumb =
    out !== undefined && out.length === cols * rows ? out : new Float32Array(cols * rows);
  const area = block * block;
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      let s = 0;
      for (let y = ty * block; y < (ty + 1) * block; y += 1) {
        const row = y * grey.width;
        for (let x = tx * block; x < (tx + 1) * block; x += 1) s += grey.data[row + x] ?? 0;
      }
      thumb[ty * cols + tx] = s / area;
    }
  }
  return thumb;
}

/** Mean grey difference between two tiny pictures of the same size, or null when they differ. */
export function frameMotion(a: Float32Array, b: Float32Array): number | null {
  if (a.length !== b.length || a.length === 0) return null;
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return s / a.length;
}

/** The value with `share` of the values below it, from a histogram of 256 levels. */
function histogramLevel(hist: Uint32Array, total: number, share: number): number {
  const target = total * share;
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v] ?? 0;
    if (seen >= target) return v;
  }
  return 255;
}

/**
 * Light, glare spots, and cover of a picture. Each cell of a coarse map gets its mean grey and
 * the bright part (80th percentile) of its darkest colour channel. White paper is bright in every
 * channel between the letters; a finger, a shadow, or a pen holder is not. A glare spot is a cell
 * near white and clearly brighter than the paper around it. Only cells well inside the paper
 * count for glare and cover.
 */
export function exposure(
  frame: RgbaFrame,
  grey: GreyImage,
  paper: PaperView | null,
  config: CaptureConfig,
): Exposure {
  const hist = new Uint32Array(256);
  for (let i = 0; i < grey.data.length; i += 1) {
    const v = grey.data[i] ?? 0;
    hist[v] = (hist[v] ?? 0) + 1;
  }
  const brightness = histogramLevel(hist, grey.data.length, 0.9);
  const cells = paper === null ? [] : innerCells(frame, grey, paper, config.exposureCell);
  if (cells.length === 0) return { brightness, paperLevel: null, glare: 0, cover: 0 };
  const sorted = cells.map((c) => c.level).sort((a, b) => a - b);
  const paperLevel = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const glare = cells.filter(
    (c) => c.mean >= config.glareLevel && c.mean - paperLevel >= config.glareMargin,
  ).length;
  const cover = cells.filter((c) => c.level < paperLevel * config.coverRatio).length;
  return {
    brightness,
    paperLevel,
    glare: glare / cells.length,
    cover: cover / cells.length,
  };
}

/** The mean grey and the paper level (bright part of the darkest channel) of one cell. */
interface CellLight {
  readonly mean: number;
  readonly level: number;
}

/** The cells well inside the paper: one cell in from each end and each edge. */
function innerCells(
  frame: RgbaFrame,
  grey: GreyImage,
  paper: PaperView,
  cell: number,
): CellLight[] {
  const cols = Math.floor(frame.width / cell);
  const rows = Math.floor(frame.height / cell);
  const { left, right, y0, y1 } = paper.edges;
  const out: CellLight[] = [];
  for (let cy = 0; cy < rows; cy += 1) {
    const top = cy * cell;
    // Rows of cells wholly inside the rows of paper, one cell in from each end.
    if (top < y0 + cell || top + cell > y1 - cell) continue;
    const mid = top + cell / 2;
    for (let cx = 0; cx < cols; cx += 1) {
      const x0 = cx * cell;
      if (x0 < edgeAt(left, mid) + cell || x0 + cell > edgeAt(right, mid) - cell) continue;
      out.push(cellLight(frame, grey, x0, top, cell));
    }
  }
  return out;
}

/** The light of the cell at (x0, top): every pixel for the mean, every second for the level. */
function cellLight(
  frame: RgbaFrame,
  grey: GreyImage,
  x0: number,
  top: number,
  cell: number,
): CellLight {
  const { width, data } = frame;
  let s = 0;
  const sample: number[] = [];
  for (let y = top; y < top + cell; y += 1) {
    for (let x = x0; x < x0 + cell; x += 1) {
      const p = y * width + x;
      s += grey.data[p] ?? 0;
      if ((x & 1) !== 0 || (y & 1) !== 0) continue;
      const i = p * 4;
      sample.push(Math.min(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0));
    }
  }
  sample.sort((a, b) => a - b);
  return { mean: s / (cell * cell), level: sample[Math.floor(sample.length * 0.8)] ?? 0 };
}
