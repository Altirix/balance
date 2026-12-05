import type { RgbaFrame } from '../../src/receipt/index';

/*
 * Synthetic camera pictures of a receipt for the capture tests: a dark table, a long sheet of
 * paper, and rows of print as dark bars of different lengths, so no two rows look the same.
 */

export const TABLE: Rgb = [60, 55, 50];
export const PAPER: Rgb = [235, 232, 228];
export const INK: Rgb = [25, 25, 25];

export type Rgb = readonly [number, number, number];

export interface SceneOptions {
  width?: number;
  height?: number;
  /** x of the left and the right paper edge at row y. */
  left?: (y: number) => number;
  right?: (y: number) => number;
  /** First and last row of the paper. */
  top?: number;
  bottom?: number;
  /** Pitch of the print rows and height of a bar. */
  pitch?: number;
  bar?: number;
}

/** A small deterministic sequence (no Math.random), from a seed. */
function sequence(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * A tall scene of a receipt. Each print row has two to four words of random length on the left
 * and a price at the right, both as dark bars, placed relative to the paper edges.
 */
export function receiptScene(options: SceneOptions = {}): RgbaFrame {
  const width = options.width ?? 320;
  const height = options.height ?? 1400;
  const left = options.left ?? (() => 40);
  const right = options.right ?? (() => 280);
  const top = options.top ?? 30;
  const bottom = options.bottom ?? height - 30;
  const pitch = options.pitch ?? 12;
  const bar = options.bar ?? 5;
  const next = sequence(7);
  // Words of each row: [start, end] as shares of the paper width.
  const rows: [number, number][][] = [];
  for (let r = 0; r * pitch < height; r += 1) {
    const words: [number, number][] = [];
    let x = 0.06;
    const count = 1 + Math.floor(next() * 4);
    for (let w = 0; w < count && x < 0.6; w += 1) {
      const len = 0.04 + next() * 0.16;
      words.push([x, Math.min(0.62, x + len)]);
      x += len + 0.03;
    }
    if (next() > 0.3) words.push([0.78 - next() * 0.1, 0.94]);
    rows.push(words);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const l = left(y);
    const r = right(y);
    const onRows = y >= top && y < bottom;
    const row = Math.floor((y - top) / pitch);
    const inBar = (y - top) % pitch < bar && y - top > pitch && y < bottom - pitch;
    const words = rows[row] ?? [];
    for (let x = 0; x < width; x += 1) {
      let c: Rgb = TABLE;
      if (onRows && x >= l && x < r) {
        c = PAPER;
        if (inBar) {
          const u = (x - l) / (r - l);
          if (words.some(([a, b]) => u >= a && u < b)) c = INK;
        }
      }
      const i = (y * width + x) * 4;
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The part of a scene from row `y` that is `height` rows high (a camera picture). */
export function crop(scene: RgbaFrame, y: number, height: number): RgbaFrame {
  const start = y * scene.width * 4;
  const data = new Uint8ClampedArray(
    (scene.data as Uint8ClampedArray).subarray(start, start + height * scene.width * 4),
  );
  return { width: scene.width, height, data };
}

/** The picture with every pixel run through `f`. */
export function mapPixels(
  frame: RgbaFrame,
  f: (rgb: Rgb, x: number, y: number) => Rgb,
): RgbaFrame {
  const data = new Uint8ClampedArray(frame.data.length);
  for (let y = 0; y < frame.height; y += 1) {
    for (let x = 0; x < frame.width; x += 1) {
      const i = (y * frame.width + x) * 4;
      const [r, g, b] = f(
        [frame.data[i] ?? 0, frame.data[i + 1] ?? 0, frame.data[i + 2] ?? 0],
        x,
        y,
      );
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return { width: frame.width, height: frame.height, data };
}

/** A box blur of radius `r`, `times` times: an out of focus picture. */
export function blur(frame: RgbaFrame, r: number, times = 1): RgbaFrame {
  let src = frame;
  for (let t = 0; t < times; t += 1) {
    const { width, height } = src;
    const out = new Uint8ClampedArray(src.data.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        for (let c = 0; c < 3; c += 1) {
          let s = 0;
          let n = 0;
          for (let dy = -r; dy <= r; dy += 1) {
            const yy = Math.min(height - 1, Math.max(0, y + dy));
            for (let dx = -r; dx <= r; dx += 1) {
              const xx = Math.min(width - 1, Math.max(0, x + dx));
              s += src.data[(yy * width + xx) * 4 + c] ?? 0;
              n += 1;
            }
          }
          out[(y * width + x) * 4 + c] = s / n;
        }
        out[(y * width + x) * 4 + 3] = 255;
      }
    }
    src = { width, height, data: out };
  }
  return src;
}
