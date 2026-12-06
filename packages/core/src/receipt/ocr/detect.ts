/*
 * The text detector of the device reader (D33): its input tensor and the post-processing of
 * its probability map (the DB rule of PaddleOCR: threshold, connected regions, the smallest
 * rotated rectangle, grown back by the unclip ratio). Pure.
 */
import { minAreaRect, unclipBox, type Point, type RotatedBox } from './geometry';
import { sampleBilinear, type OcrPicture } from './picture';

/** A region of the detector map. */
export interface DetectedBox extends RotatedBox {
  /** Mean text probability inside the region. */
  readonly score: number;
}

/** Settings of the DB post-processing (PaddleOCR defaults). */
export interface DbOptions {
  /** Probability above which a pixel is text. */
  readonly threshold: number;
  /** Mean probability a region needs. */
  readonly boxThreshold: number;
  /** Growth of the region (the shrink of the training labels undone). */
  readonly unclipRatio: number;
  /** Smallest side of a kept region, in map pixels, before the growth. */
  readonly minSide: number;
  /** Most regions kept. */
  readonly maxBoxes: number;
}

export const DB_DEFAULTS: DbOptions = {
  threshold: 0.3,
  boxThreshold: 0.6,
  unclipRatio: 1.5,
  minSide: 3,
  maxBoxes: 1000,
};

/**
 * The text regions of a DB probability map (`width` by `height`, row major). Regions are the
 * 8-connected pixels above the threshold; each gives its smallest rotated rectangle, grown by
 * the unclip rule. Ordered top to bottom, then left to right.
 */
export function dbBoxes(
  prob: ArrayLike<number>,
  width: number,
  height: number,
  options: DbOptions = DB_DEFAULTS,
): DetectedBox[] {
  const label = new Int32Array(width * height);
  const out: DetectedBox[] = [];
  const stack: number[] = [];
  let next = 0;
  for (let start = 0; start < width * height; start += 1) {
    if (label[start] !== 0 || (prob[start] ?? 0) <= options.threshold) continue;
    next += 1;
    label[start] = next;
    stack.push(start);
    // Per row of the region: its left and right pixel, for the hull.
    const rowMin = new Map<number, number>();
    const rowMax = new Map<number, number>();
    let sum = 0;
    let count = 0;
    while (stack.length > 0) {
      const at = stack.pop() as number;
      const x = at % width;
      const y = (at - x) / width;
      sum += prob[at] ?? 0;
      count += 1;
      if (x < (rowMin.get(y) ?? Infinity)) rowMin.set(y, x);
      if (x > (rowMax.get(y) ?? -Infinity)) rowMax.set(y, x);
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width || (dx === 0 && dy === 0)) continue;
          const k = ny * width + nx;
          if (label[k] === 0 && (prob[k] ?? 0) > options.threshold) {
            label[k] = next;
            stack.push(k);
          }
        }
      }
    }
    const score = sum / count;
    if (score < options.boxThreshold) continue;
    const points: Point[] = [];
    for (const [y, x0] of rowMin) {
      const x1 = (rowMax.get(y) as number) + 1;
      points.push({ x: x0, y }, { x: x1, y }, { x: x0, y: y + 1 }, { x: x1, y: y + 1 });
    }
    const rect = minAreaRect(points);
    if (Math.min(rect.width, rect.height) < options.minSide) continue;
    out.push({ ...unclipBox(rect, options.unclipRatio), score });
    if (out.length >= options.maxBoxes) break;
  }
  return out.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

/** Detector size: the picture scaled so its longer side is at most `limit`, both sides /32. */
export function detectorSize(
  width: number,
  height: number,
  limit: number,
): { w: number; h: number } {
  const scale = Math.min(1, limit / Math.max(width, height));
  const round = (v: number): number => Math.max(32, Math.round((v * scale) / 32) * 32);
  return { w: round(width), h: round(height) };
}

/**
 * The detector input: the picture scaled to `w` by `h` (multiples of 32), BGR planes, ImageNet
 * mean and deviation (the PaddleOCR detector preprocessing). Area averaging when shrinking.
 */
export function detectorTensor(pic: OcrPicture, w: number, h: number): Float32Array {
  const mean = [0.406, 0.456, 0.485]; // B, G, R
  const std = [0.225, 0.224, 0.229];
  const out = new Float32Array(3 * w * h);
  const plane = w * h;
  const sx = pic.width / w;
  const sy = pic.height / h;
  const stepsX = Math.max(1, Math.round(sx));
  const stepsY = Math.max(1, Math.round(sy));
  const n = stepsX * stepsY;
  const channels = pic.channels === 1 ? [0] : [2, 1, 0]; // output B, G, R from RGB
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      for (let k = 0; k < channels.length; k += 1) {
        const c = channels[k] as number;
        let v = 0;
        for (let j = 0; j < stepsY; j += 1) {
          const yy = (y + (j + 0.5) / stepsY) * sy - 0.5;
          for (let i = 0; i < stepsX; i += 1) {
            v += sampleBilinear(pic, (x + (i + 0.5) / stepsX) * sx - 0.5, yy, c);
          }
        }
        v /= n * 255;
        if (channels.length === 1) {
          for (let q = 0; q < 3; q += 1)
            out[q * plane + y * w + x] = (v - (mean[q] as number)) / (std[q] as number);
        } else out[k * plane + y * w + x] = (v - (mean[k] as number)) / (std[k] as number);
      }
    }
  }
  return out;
}

