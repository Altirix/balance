import { at } from '@balance/core';
import type { OcrLine, OcrPage } from './types';

const QUARTER_TURNS = [0, 90, 180, 270] as const;

/*
 * The text layer of a digital receipt PDF (04 Algorithms section 3.13) as the OCR page that the
 * layout reader and the text parser read. A PDF text item is a run of glyphs drawn with one
 * text matrix. The app gets the items from the PDF library; this file only needs their strings,
 * their matrices, and the page's view matrix, so the PDF library stays out of core.
 *
 *   1. Each item goes to the pixels of the rendered page: the view matrix times the item matrix.
 *      Its baseline start, its direction, its font height and its advance follow from that.
 *   2. Items far from the main text direction are left out (a stamp at an angle, a side label).
 *      `textRotation` tells the caller how to turn the page so that the main direction is
 *      left to right.
 *   3. Items are grouped into lines by their baseline, then sorted left to right on it. So the
 *      order in the file (content order, a right-to-left run, a price column drawn before the
 *      names) does not matter: the visual order does.
 *   4. Inside a line, glyphs closer than a letter gap join with no space (a word drawn glyph by
 *      glyph), wider gaps give one space, and a gap of `COLUMN_GAP` font heights or more starts a
 *      new segment (a table column). Each segment is one OCR line with its box, so the row joining
 *      of the layout reader (`buildRows`) puts the columns of a row together, as it does for the
 *      boxes of an OCR engine.
 *
 * Every line has confidence 100: the text is the document's own, not a reading. Pure.
 */

/** A 2D affine matrix `[a, b, c, d, e, f]` as PDF writes it. */
export type PdfMatrix = readonly [number, number, number, number, number, number];

/** One text item of a PDF page, as the PDF library gives it. */
export interface PdfTextItem {
  readonly str: string;
  readonly transform: readonly number[];
  readonly width: number;
  readonly height?: number;
  readonly dir?: string;
}

/** Options of `ocrPageFromTextItems`. */
export interface PdfTextPageOptions {
  readonly viewport: PdfMatrix;
  readonly width: number;
  readonly height: number;
}

/** The OCR page of a text layer, and how much text it held. */
export interface PdfTextPage extends OcrPage {
  readonly chars: number;
  readonly skipped: number;
}

const PDF_COLUMN_GAP = 1.6;
const BASELINE_SHARE = 0.4;
const LETTER_GAP = 0.12;
const SPACE_OVER_LETTER = 0.12;
const ANGLE_TOLERANCE = 20;
const ASCENT = 0.8;
const DESCENT = 0.22;
const MIN_LETTER_GAPS = 3;

const LIGATURES: Readonly<Record<string, string>> = {
  ﬀ: 'ff',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st',
};

const INVISIBLE = new Set(['­', '​', '‌', '‍', '⁠', '﻿']);

/** The text of an item: ligatures spelled out, invisible characters out, spaces made plain. */
export function pdfItemText(str: string): string {
  let out = '';
  for (const ch of str) {
    if (INVISIBLE.has(ch)) continue;
    const lig = LIGATURES[ch];
    if (lig !== undefined) out += lig;
    else if (ch === ' ' || ch === '\t' || ch === ' ' || ch === ' ') out += ' ';
    else out += ch;
  }
  return out;
}

function multiplyMatrix(m1: readonly number[], m2: readonly number[]): PdfMatrix {
  const [a1 = 0, b1 = 0, c1 = 0, d1 = 0, e1 = 0, f1 = 0] = m1;
  const [a2 = 0, b2 = 0, c2 = 0, d2 = 0, e2 = 0, f2 = 0] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/**
 * The view matrix of a page as the PDF library makes it (`PageViewport`): the view box scaled,
 * turned clockwise by `rotation` (0, 90, 180, 270), and flipped so y grows down.
 */
export function viewportMatrix(
  viewBox: readonly [number, number, number, number],
  scale: number,
  rotation: number,
): { transform: PdfMatrix; width: number; height: number } {
  const [x0, y0, x1, y1] = viewBox;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const r = ((rotation % 360) + 360) % 360;
  let [a, b, c, d] = [1, 0, 0, -1];
  if (r === 90) [a, b, c, d] = [0, 1, 1, 0];
  else if (r === 180) [a, b, c, d] = [-1, 0, 0, 1];
  else if (r === 270) [a, b, c, d] = [0, -1, -1, 0];
  let ox: number;
  let oy: number;
  let width: number;
  let height: number;
  if (a === 0) {
    ox = Math.abs(cy - y0) * scale;
    oy = Math.abs(cx - x0) * scale;
    width = (y1 - y0) * scale;
    height = (x1 - x0) * scale;
  } else {
    ox = Math.abs(cx - x0) * scale;
    oy = Math.abs(cy - y0) * scale;
    width = (x1 - x0) * scale;
    height = (y1 - y0) * scale;
  }
  return {
    transform: [
      a * scale,
      b * scale,
      c * scale,
      d * scale,
      ox - a * scale * cx - c * scale * cy,
      oy - b * scale * cx - d * scale * cy,
    ],
    width,
    height,
  };
}

interface Run {
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
  readonly base: number;
  readonly size: number;
  readonly order: number;
}

function solidChars(text: string): number {
  let n = 0;
  for (const ch of text) if (ch.trim() !== '') n += 1;
  return n;
}

function angleOf(m: PdfMatrix): number {
  const deg = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

function angleGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function mainAngle(items: readonly PdfTextItem[], viewport: PdfMatrix): 0 | 90 | 180 | 270 {
  const weight = [0, 0, 0, 0];
  for (const item of items) {
    const chars = solidChars(item.str);
    if (chars === 0) continue;
    const m = multiplyMatrix(viewport, item.transform);
    const quarter = Math.round(angleOf(m) / 90) % 4;
    weight[quarter] = (weight[quarter] ?? 0) + chars;
  }
  let best = 0;
  for (let q = 1; q < 4; q += 1) if ((weight[q] ?? 0) > (weight[best] ?? 0)) best = q;
  return at(QUARTER_TURNS, best);
}

/**
 * The quarter turn (clockwise, in degrees) to add to the rendering of a page so that its main text
 * runs left to right: 0 for an upright page.
 */
export function textRotation(items: readonly PdfTextItem[], viewport: PdfMatrix): number {
  return (360 - mainAngle(items, viewport)) % 360;
}

/** Characters other than spaces in the items: how much text the page has. */
export function pdfTextChars(items: readonly PdfTextItem[]): number {
  let n = 0;
  for (const item of items) n += solidChars(pdfItemText(item.str));
  return n;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  return at(sorted, Math.floor(sorted.length / 2));
}

function runsOf(
  items: readonly PdfTextItem[],
  viewport: PdfMatrix,
): { runs: Run[]; skipped: number } {
  const main = mainAngle(items, viewport);
  // Turn the page coordinates back by the main angle, so the main text runs along +x.
  const rad = (-main * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const turn = (x: number, y: number): [number, number] => [x * cos - y * sin, x * sin + y * cos];
  const scale = Math.sqrt(Math.abs(viewport[0] * viewport[3] - viewport[1] * viewport[2]));
  const runs: Run[] = [];
  let skipped = 0;
  items.forEach((item, order) => {
    const text = pdfItemText(item.str);
    if (text.trim() === '' || item.transform.length < 6) return;
    const m = multiplyMatrix(viewport, item.transform);
    if (!m.every((v) => Number.isFinite(v))) return;
    if (angleGap(angleOf(m), main) > ANGLE_TOLERANCE) {
      skipped += 1;
      return;
    }
    const size = Math.hypot(m[2], m[3]);
    const advance = Math.max(0, item.width) * scale;
    if (!(size > 0)) return;
    const [x, base] = turn(m[4], m[5]);
    // Leading and trailing spaces of the run move its text edges, not its place.
    const lead = text.length - text.trimStart().length;
    const trail = text.length - text.trimEnd().length;
    const perChar = advance / Math.max(1, text.length);
    runs.push({
      text: text.trim(),
      x0: x + lead * perChar,
      x1: x + advance - trail * perChar,
      base,
      size,
      order,
    });
  });
  return { runs, skipped };
}

function groupLines(runs: readonly Run[]): Run[][] {
  const sorted = [...runs].sort((a, b) => a.base - b.base || a.x0 - b.x0 || a.order - b.order);
  const lines: { base: number; size: number; runs: Run[] }[] = [];
  for (const run of sorted) {
    let target: (typeof lines)[number] | null = null;
    // The nearest line above within reach (lines are few per height; look back a little).
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 3; k -= 1) {
      const line = at(lines, k);
      const reach = BASELINE_SHARE * Math.min(line.size, run.size);
      if (Math.abs(line.base - run.base) <= reach) {
        target = line;
        break;
      }
    }
    if (target === null) lines.push({ base: run.base, size: run.size, runs: [run] });
    else target.runs.push(run);
  }
  return lines.map((l) => [...l.runs].sort((a, b) => a.x0 - b.x0 || a.order - b.order));
}

function segmentsOf(runs: readonly Run[]): OcrLine[] {
  const size = median(runs.map((r) => r.size));
  // The letter spacing of the line, from gaps between single glyphs (a word drawn glyph by glyph,
  // maybe with wide tracking).
  const glyphGaps: number[] = [];
  for (let i = 1; i < runs.length; i += 1) {
    const a = at(runs, i - 1);
    const b = at(runs, i);
    if (a.text.length === 1 && b.text.length === 1) glyphGaps.push(b.x0 - a.x1);
  }
  const letterGap =
    glyphGaps.length >= MIN_LETTER_GAPS ? Math.max(0, median(glyphGaps)) : LETTER_GAP * size;
  const spaceAt = Math.max(LETTER_GAP * size, letterGap + SPACE_OVER_LETTER * size);
  const columnAt = PDF_COLUMN_GAP * size;
  const out: OcrLine[] = [];
  let text = '';
  let x0 = 0;
  let x1 = 0;
  let top = 0;
  let bottom = 0;
  const flush = (): void => {
    const clean = text.replace(/ {2,}/g, ' ').trim();
    if (clean !== '') {
      out.push({ text: clean, confidence: 100, bbox: { x0, y0: top, x1, y1: bottom } });
    }
    text = '';
  };
  runs.forEach((run, i) => {
    const runTop = run.base - ASCENT * run.size;
    const runBottom = run.base + DESCENT * run.size;
    if (i > 0) {
      const gap = run.x0 - x1;
      if (gap >= columnAt) flush();
      else if (gap >= spaceAt) text += ' ';
    }
    if (text === '') {
      x0 = run.x0;
      x1 = run.x1;
      top = runTop;
      bottom = runBottom;
    }
    text += run.text;
    x1 = Math.max(x1, run.x1);
    top = Math.min(top, runTop);
    bottom = Math.max(bottom, runBottom);
  });
  flush();
  return out;
}

/**
 * The OCR page of a text layer: one line for each column cell of each printed line, with its box on
 * the rendering, top to bottom, left to right.
 */
export function ocrPageFromTextItems(
  items: readonly PdfTextItem[],
  options: PdfTextPageOptions,
): PdfTextPage {
  const { runs, skipped } = runsOf(items, options.viewport);
  const lines = groupLines(runs).flatMap(segmentsOf);
  let chars = 0;
  for (const run of runs) chars += solidChars(run.text);
  // Boxes match the rendering only when its text runs left to right: else no size, so no line
  // gets a position (the caller turns the rendering with `textRotation` first).
  if (mainAngle(items, options.viewport) !== 0) return { lines, chars, skipped };
  return { lines, width: options.width, height: options.height, chars, skipped };
}
