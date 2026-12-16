/*
 * The line recogniser of the device reader (D33): the strip cut out of the picture for each
 * text box, the greedy CTC decoding of its output, the class list of a dictionary, and the
 * spaces put back where the recogniser dropped them. Pure.
 */
import type { RotatedBox } from './geometry';
import { addBilinear, type OcrPicture } from './picture';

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

/**
 * Cuts a rotated box out of the picture as a strip `height` pixels high, its width in proportion
 * (at least 8, at most `maxWidth`), into `out` at plane stride `planeWidth` (the batch width),
 * BGR planes scaled to -1..1 (the PaddleOCR recogniser preprocessing). Returns the strip width.
 */
export function cutStrip(
  pic: OcrPicture,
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
  const sample = new Float64Array(pic.channels);
  // B, G, R planes from RGB (channel 2 - k of the picture); one grey channel fills all three.
  const source = pic.channels === 1 ? [0, 0, 0] : [2, 1, 0];
  for (let v = 0; v < height; v += 1) {
    const sv = ((v + 0.5) / height - 0.5) * box.height;
    for (let u = 0; u < w; u += 1) {
      const su = ((u + 0.5) / w - 0.5) * box.width;
      sample.fill(0);
      addBilinear(pic, box.cx + su * ux - sv * uy - 0.5, box.cy + su * uy + sv * ux - 0.5, sample);
      for (let k = 0; k < 3; k += 1) {
        out[outOffset + k * plane + v * planeWidth + u] =
          (sample[source[k] as number] as number) / 127.5 - 1;
      }
    }
  }
  return w;
}
