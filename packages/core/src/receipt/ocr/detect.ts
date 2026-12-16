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
  const map: ProbMap = { prob, width, height, threshold: options.threshold };
  const label = new Int32Array(width * height);
  const out: DetectedBox[] = [];
  let next = 0;
  for (let start = 0; start < width * height; start += 1) {
    if (label[start] !== 0 || (prob[start] ?? 0) <= options.threshold) continue;
    next += 1;
    const region = growRegion(map, label, start, next);
    const score = region.sum / region.count;
    if (score < options.boxThreshold) continue;
    const rect = minAreaRect(regionHull(region));
    if (Math.min(rect.width, rect.height) < options.minSide) continue;
    out.push({ ...unclipBox(rect, options.unclipRatio), score });
    if (out.length >= options.maxBoxes) break;
  }
  return out.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

/** A probability map and its text threshold. */
interface ProbMap {
  readonly prob: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
  readonly threshold: number;
}

/** A connected region: its probability sum, its pixel count, and per row its left and right. */
interface Region {
  sum: number;
  count: number;
  readonly rowMin: Map<number, number>;
  readonly rowMax: Map<number, number>;
}

/** Labels the 8-connected text pixels from `start` with `id`. */
function growRegion(map: ProbMap, label: Int32Array, start: number, id: number): Region {
  const { prob, width } = map;
  const region: Region = { sum: 0, count: 0, rowMin: new Map(), rowMax: new Map() };
  label[start] = id;
  const stack = [start];
  while (stack.length > 0) {
    const at = stack.pop() as number;
    const x = at % width;
    const y = (at - x) / width;
    region.sum += prob[at] ?? 0;
    region.count += 1;
    if (x < (region.rowMin.get(y) ?? Infinity)) region.rowMin.set(y, x);
    if (x > (region.rowMax.get(y) ?? -Infinity)) region.rowMax.set(y, x);
    pushNeighbours(map, label, x, y, id, stack);
  }
  return region;
}

/** Labels the unlabelled text pixels around (x, y) with `id` and puts them on the stack. */
function pushNeighbours(
  map: ProbMap,
  label: Int32Array,
  x: number,
  y: number,
  id: number,
  stack: number[],
): void {
  const { prob, width, height, threshold } = map;
  const y0 = Math.max(0, y - 1);
  const y1 = Math.min(height - 1, y + 1);
  const x0 = Math.max(0, x - 1);
  const x1 = Math.min(width - 1, x + 1);
  for (let ny = y0; ny <= y1; ny += 1) {
    for (let nx = x0; nx <= x1; nx += 1) {
      const k = ny * width + nx;
      if (label[k] !== 0 || (prob[k] ?? 0) <= threshold) continue;
      label[k] = id;
      stack.push(k);
    }
  }
}

/** The corners of the pixels at the ends of each row of a region, for the hull. */
function regionHull(region: Region): Point[] {
  const points: Point[] = [];
  for (const [y, x0] of region.rowMin) {
    const x1 = (region.rowMax.get(y) as number) + 1;
    points.push({ x: x0, y }, { x: x1, y }, { x: x0, y: y + 1 }, { x: x1, y: y + 1 });
  }
  return points;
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
  const out = new Float32Array(3 * w * h);
  const grid: SampleGrid = {
    sx: pic.width / w,
    sy: pic.height / h,
    stepsX: Math.max(1, Math.round(pic.width / w)),
    stepsY: Math.max(1, Math.round(pic.height / h)),
  };
  const plane = w * h;
  // Output B, G, R planes from RGB; one grey channel fills all three.
  const grey = pic.channels === 1;
  const channels = grey ? [0] : [2, 1, 0];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      channels.forEach((c, k) => {
        const v = areaMean(pic, grid, x, y, c);
        for (const q of grey ? [0, 1, 2] : [k]) {
          out[q * plane + y * w + x] = (v - (MEAN_BGR[q] as number)) / (STD_BGR[q] as number);
        }
      });
    }
  }
  return out;
}

/** ImageNet mean and deviation, in B, G, R order. */
const MEAN_BGR = [0.406, 0.456, 0.485];
const STD_BGR = [0.225, 0.224, 0.229];

/** The scale from the tensor to the picture and the samples per tensor pixel on each axis. */
interface SampleGrid {
  readonly sx: number;
  readonly sy: number;
  readonly stepsX: number;
  readonly stepsY: number;
}

/** The mean of channel `c` over the picture area of tensor pixel (x, y), from 0 to 1. */
function areaMean(pic: OcrPicture, grid: SampleGrid, x: number, y: number, c: number): number {
  const { sx, sy, stepsX, stepsY } = grid;
  let v = 0;
  for (let j = 0; j < stepsY; j += 1) {
    const yy = (y + (j + 0.5) / stepsY) * sy - 0.5;
    for (let i = 0; i < stepsX; i += 1) {
      v += sampleBilinear(pic, (x + (i + 0.5) / stepsX) * sx - 0.5, yy, c);
    }
  }
  return v / (stepsX * stepsY * 255);
}
