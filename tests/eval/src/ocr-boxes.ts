/**
 * Pure helpers of the OCR bake-off (ocr-bakeoff.ts): the post-processing of a PaddleOCR style
 * reader (a DB text detector and a CTC line recogniser, run with ONNX Runtime) and the adapter
 * from its text boxes to the OCR page that `readReceiptLayout` of core reads. No I/O, no model:
 * the unit tests feed synthetic maps and boxes.
 *
 * The detector gives a map of text probability. Its regions are found here (threshold,
 * connected regions, the smallest rotated rectangle, grown back by the DB unclip rule). Each
 * region is cut out of the picture as a strip 48 pixels high and read by the recogniser, whose
 * output is decoded by the greedy CTC rule. The boxes are segments, often one word or one column
 * of a receipt row, so the adapter can also join the segments of a row into one line, along the
 * slope of the row, before the layout reader builds its rows.
 */
import type { OcrBox, OcrLine, OcrPage } from '@balance/core';

/** A rotated rectangle: centre, size along its own axes, angle of the width axis in radians. */
export interface RotatedBox {
  readonly cx: number;
  readonly cy: number;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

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

interface Point {
  readonly x: number;
  readonly y: number;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Convex hull, counter clockwise (monotone chain). */
export function convexHull(points: readonly Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length <= 2) return p;
  const lower: Point[] = [];
  for (const q of p) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2] as Point, lower[lower.length - 1] as Point, q) <= 0
    )
      lower.pop();
    lower.push(q);
  }
  const upper: Point[] = [];
  for (let i = p.length - 1; i >= 0; i -= 1) {
    const q = p[i] as Point;
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2] as Point, upper[upper.length - 1] as Point, q) <= 0
    )
      upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * The smallest rectangle around the points (one side on a hull edge). The width axis is the one
 * nearer to the horizontal, so the angle is within plus or minus 45 degrees.
 */
export function minAreaRect(points: readonly Point[]): RotatedBox {
  const hull = convexHull(points);
  let best: RotatedBox | null = null;
  let bestArea = Infinity;
  const n = hull.length;
  for (let i = 0; i < Math.max(1, n); i += 1) {
    const a = hull[i] as Point;
    const b = hull[(i + 1) % n] as Point;
    let ux = b.x - a.x;
    let uy = b.y - a.y;
    const len = Math.hypot(ux, uy);
    if (len === 0) {
      ux = 1;
      uy = 0;
    } else {
      ux /= len;
      uy /= len;
    }
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of hull) {
      const u = q.x * ux + q.y * uy;
      const v = -q.x * uy + q.y * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = {
        cx: mu * ux - mv * uy,
        cy: mu * uy + mv * ux,
        width: maxU - minU,
        height: maxV - minV,
        angle: Math.atan2(uy, ux),
      };
    }
  }
  return normaliseAngle(best ?? { cx: 0, cy: 0, width: 0, height: 0, angle: 0 });
}

/** The same rectangle with the angle of its width axis within plus or minus 45 degrees. */
export function normaliseAngle(box: RotatedBox): RotatedBox {
  let { width, height, angle } = box;
  // Fold to (-90, 90].
  while (angle > Math.PI / 2) angle -= Math.PI;
  while (angle <= -Math.PI / 2) angle += Math.PI;
  if (angle > Math.PI / 4) {
    angle -= Math.PI / 2;
    [width, height] = [height, width];
  } else if (angle < -Math.PI / 4) {
    angle += Math.PI / 2;
    [width, height] = [height, width];
  }
  return { cx: box.cx, cy: box.cy, width, height, angle };
}

/** The DB unclip rule on a rectangle: each side moves out by area times ratio over perimeter. */
export function unclip(box: RotatedBox, ratio: number): RotatedBox {
  const perimeter = 2 * (box.width + box.height);
  if (perimeter === 0) return box;
  const d = (box.width * box.height * ratio) / perimeter;
  return { ...box, width: box.width + 2 * d, height: box.height + 2 * d };
}

/** Corners of a rotated rectangle: top left, top right, bottom right, bottom left. */
export function corners(box: RotatedBox): Point[] {
  const ux = Math.cos(box.angle);
  const uy = Math.sin(box.angle);
  const hw = box.width / 2;
  const hh = box.height / 2;
  const at = (su: number, sv: number): Point => ({
    x: box.cx + su * hw * ux - sv * hh * uy,
    y: box.cy + su * hw * uy + sv * hh * ux,
  });
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

/** The box after a scale of x and y (the map of the detector to the picture). */
export function scaleBox(box: RotatedBox, sx: number, sy: number): RotatedBox {
  const c = corners(box).map((p) => ({ x: p.x * sx, y: p.y * sy }));
  const [p0, p1, , p3] = c as [Point, Point, Point, Point];
  return normaliseAngle({
    cx: box.cx * sx,
    cy: box.cy * sy,
    width: Math.hypot(p1.x - p0.x, p1.y - p0.y),
    height: Math.hypot(p3.x - p0.x, p3.y - p0.y),
    angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
  });
}

/** Axis aligned box around a rotated one. */
export function axisBox(box: RotatedBox): OcrBox {
  const c = corners(box);
  return {
    x0: Math.min(...c.map((p) => p.x)),
    y0: Math.min(...c.map((p) => p.y)),
    x1: Math.max(...c.map((p) => p.x)),
    y1: Math.max(...c.map((p) => p.y)),
  };
}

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
    out.push({ ...unclip(rect, options.unclipRatio), score });
    if (out.length >= options.maxBoxes) break;
  }
  return out.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

/** Text of one recogniser output and where each character sits along the strip. */
export interface CtcText {
  readonly text: string;
  /** Mean probability of the kept characters, 0 to 1 (0 for no text). */
  readonly confidence: number;
  /** For each character, its place along the strip, 0 (left) to 1 (right). */
  readonly positions: readonly number[];
}

/**
 * Greedy CTC decoding of `steps` rows of `classes` probabilities (class 0 is the blank, class k
 * is `charset[k - 1]`). A repeated class counts once until a different class comes between.
 * `usedSteps` (default `steps`) is the share of the steps that cover the strip itself and not
 * its padding: positions are relative to it.
 */
export function ctcDecode(
  probs: ArrayLike<number>,
  steps: number,
  classes: number,
  charset: readonly string[],
  offset = 0,
  usedSteps = steps,
): CtcText {
  let text = '';
  let sum = 0;
  let kept = 0;
  const positions: number[] = [];
  let previous = -1;
  for (let t = 0; t < steps; t += 1) {
    let best = 0;
    let bestP = -Infinity;
    const base = offset + t * classes;
    for (let c = 0; c < classes; c += 1) {
      const p = probs[base + c] ?? 0;
      if (p > bestP) {
        bestP = p;
        best = c;
      }
    }
    if (best !== 0 && best !== previous) {
      const ch = charset[best - 1];
      if (ch !== undefined) {
        text += ch;
        sum += bestP;
        kept += 1;
        positions.push(Math.min(1, (t + 0.5) / Math.max(1, usedSteps)));
      }
    }
    previous = best;
  }
  return { text, confidence: kept === 0 ? 0 : sum / kept, positions };
}

/**
 * The class list of a dictionary file: one entry per line, then the space when it fits. Empty
 * lines are dropped when the list is otherwise one too long for the model (the PP-OCRv5 file of
 * npm has a stray empty line near its start, and its last line is the space).
 */
export function charsetOf(dictionary: string, classes: number): string[] {
  let lines = dictionary.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length + 1 > classes) lines = lines.filter((l) => l !== '');
  if (lines.length + 1 < classes) lines.push(' ');
  return lines;
}

/**
 * The classes after the blank of the English recognisers v3 and v4 (97 outputs): the PaddleOCR
 * English dictionary (`en_dict.txt`: 94 printable ASCII characters in its order, then a space
 * line), then the space that the recogniser setting `use_space_char` adds. Both spaces are kept.
 */
export const EN_CHARSET: readonly string[] = [
  ...'0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~!"#$%&\'()*+,-./',
  ' ',
  ' ',
];

/**
 * Spaces put back where the recogniser dropped them. Receipt print is monospaced, so the
 * characters of a strip sit at a steady pitch; a gap of more than `factor` times the median pitch
 * between two characters is a space. The English recognisers often join words of receipt print
 * ("TOTALNUMBEROFITEMS"), and the layout reader needs its keywords as words.
 */
export function spaceByGaps(decoded: CtcText, factor = 1.6): string {
  const chars = [...decoded.text];
  if (chars.length < 3 || chars.length !== decoded.positions.length) return decoded.text;
  const gaps: number[] = [];
  for (let i = 1; i < chars.length; i += 1) {
    if (chars[i] !== ' ' && chars[i - 1] !== ' ')
      gaps.push((decoded.positions[i] as number) - (decoded.positions[i - 1] as number));
  }
  if (gaps.length < 2) return decoded.text;
  const sorted = [...gaps].sort((a, b) => a - b);
  const pitch = sorted[Math.floor(sorted.length / 2)] as number;
  if (pitch <= 0) return decoded.text;
  let out = chars[0] as string;
  for (let i = 1; i < chars.length; i += 1) {
    const gap = (decoded.positions[i] as number) - (decoded.positions[i - 1] as number);
    if (chars[i] !== ' ' && chars[i - 1] !== ' ' && gap > pitch * factor) out += ' ';
    out += chars[i] as string;
  }
  return out;
}

/** A read segment: its rectangle in the picture, its text and confidence (0 to 1). */
export interface ReadBox {
  readonly box: RotatedBox;
  readonly text: string;
  readonly confidence: number;
}

/** How the adapter hands the segments to the layout reader. */
export type Grouping = 'segments' | 'rows';

/**
 * Joins the segments of one printed row: segments are taken left to right, and one joins a row
 * when it starts right of the row's last segment and its centre is within half a text height of
 * the line through that segment (along the segment's slope). Rows come out top to bottom.
 */
export function groupRows(boxes: readonly ReadBox[]): ReadBox[][] {
  const used = boxes.filter((b) => b.text.trim() !== '');
  const order = [...used].sort((a, b) => axisBox(a.box).x0 - axisBox(b.box).x0);
  const rows: ReadBox[][] = [];
  for (const seg of order) {
    const box = seg.box;
    const left = axisBox(box).x0;
    let bestRow: ReadBox[] | null = null;
    let bestGap = Infinity;
    for (const row of rows) {
      const last = row[row.length - 1] as ReadBox;
      const lb = last.box;
      const lastRight = axisBox(lb).x1;
      const tall = Math.min(lb.height, box.height);
      // Starts after the last one (a little overlap of the grown boxes allowed).
      if (left < lastRight - tall * 0.5) continue;
      const predicted = lb.cy + Math.tan(lb.angle) * (box.cx - lb.cx);
      const gap = Math.abs(box.cy - predicted);
      if (gap <= tall * 0.5 && gap < bestGap) {
        bestGap = gap;
        bestRow = row;
      }
    }
    if (bestRow === null) rows.push([seg]);
    else bestRow.push(seg);
  }
  return rows.sort((a, b) => (a[0] as ReadBox).box.cy - (b[0] as ReadBox).box.cy);
}

/**
 * The OCR page of `readReceiptLayout` from read segments. With `segments`, one OCR line per
 * segment (the layout reader then joins segments side by side by their boxes); with `rows`, the
 * segments of a row are joined here first (see `groupRows`), so a sloped row stays one line.
 * Confidence goes from 0..1 to 0..100; boxes are axis aligned.
 */
export function toOcrPage(boxes: readonly ReadBox[], grouping: Grouping = 'rows'): OcrPage {
  const lines: OcrLine[] = [];
  if (grouping === 'segments') {
    for (const b of boxes) {
      const text = b.text.trim();
      if (text === '') continue;
      lines.push({ text, confidence: b.confidence * 100, bbox: axisBox(b.box) });
    }
    return { lines };
  }
  for (const row of groupRows(boxes)) {
    const parts = row.map((b) => axisBox(b.box));
    lines.push({
      text: row.map((b) => b.text.trim()).join(' '),
      confidence: Math.min(...row.map((b) => b.confidence)) * 100,
      bbox: {
        x0: Math.min(...parts.map((p) => p.x0)),
        // The row's height is that of a segment, not of the slope across the row.
        y0: Math.min(...parts.map((p) => p.y0)),
        x1: Math.max(...parts.map((p) => p.x1)),
        y1: Math.max(...parts.map((p) => p.y1)),
      },
    });
  }
  return { lines };
}

/** Pixels of a picture for the models: 1 (grey) or 3 (RGB) channels, row major, interleaved. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly channels: 1 | 3;
  readonly data: Uint8Array;
}

/** RGB (alpha dropped) from RGBA. */
export function rgbFromRgba(rgba: ArrayLike<number>, width: number, height: number): Picture {
  const data = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < width * height; i += 1, j += 3) {
    data[j] = rgba[i * 4] ?? 0;
    data[j + 1] = rgba[i * 4 + 1] ?? 0;
    data[j + 2] = rgba[i * 4 + 2] ?? 0;
  }
  return { width, height, channels: 3, data };
}

function sample(pic: Picture, x: number, y: number, c: number): number {
  const xi = Math.max(0, Math.min(pic.width - 1, x));
  const yi = Math.max(0, Math.min(pic.height - 1, y));
  const x0 = Math.floor(xi);
  const y0 = Math.floor(yi);
  const x1 = Math.min(pic.width - 1, x0 + 1);
  const y1 = Math.min(pic.height - 1, y0 + 1);
  const fx = xi - x0;
  const fy = yi - y0;
  const ch = pic.channels;
  const at = (xx: number, yy: number): number => pic.data[(yy * pic.width + xx) * ch + c] ?? 0;
  return (
    (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) +
    (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy
  );
}

/**
 * The detector input: the picture scaled to `w` by `h` (multiples of 32), BGR planes, ImageNet
 * mean and deviation (the PaddleOCR detector preprocessing). Area averaging when shrinking.
 */
export function detectorTensor(pic: Picture, w: number, h: number): Float32Array {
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
            v += sample(pic, (x + (i + 0.5) / stepsX) * sx - 0.5, yy, c);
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

/**
 * Cuts a rotated box out of the picture as a strip `height` pixels high, its width in proportion
 * (at least 8, at most `maxWidth`), into `out` at plane stride `planeWidth` (the batch width),
 * BGR planes scaled to -1..1 (the PaddleOCR recogniser preprocessing). Returns the strip width.
 */
export function cutStrip(
  pic: Picture,
  box: RotatedBox,
  height: number,
  maxWidth: number,
  out: Float32Array,
  outOffset: number,
  planeWidth: number,
): number {
  const w = Math.max(8, Math.min(maxWidth, Math.round((height * box.width) / box.height)));
  const ux = Math.cos(box.angle);
  const uy = Math.sin(box.angle);
  const plane = planeWidth * height;
  for (let v = 0; v < height; v += 1) {
    const sv = ((v + 0.5) / height - 0.5) * box.height;
    for (let u = 0; u < w; u += 1) {
      const su = ((u + 0.5) / w - 0.5) * box.width;
      const x = box.cx + su * ux - sv * uy - 0.5;
      const y = box.cy + su * uy + sv * ux - 0.5;
      for (let k = 0; k < 3; k += 1) {
        const c = pic.channels === 1 ? 0 : 2 - k;
        out[outOffset + k * plane + v * planeWidth + u] = sample(pic, x, y, c) / 127.5 - 1;
      }
    }
  }
  return w;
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
