import {
  SCAN_TEXT_MAX_CHARS,
  SCAN_TEXT_MAX_LINE_LENGTH,
  SCAN_TEXT_MAX_LINES,
} from '@balance/schema';
import { cleanLine } from './clean';
import type { OcrBox, OcrPage } from './types';

/*
 * From the OCR input to visual rows. With a box on every line, lines that overlap in height and
 * sit side by side are one row (a name on the left and its price on the right, read by the OCR
 * as two lines). Lines that share their width are one over the other, so two rows, even when
 * their boxes share height (the box of a sloped line is tall). Without boxes, each line is a
 * row, in text order.
 */

/** One input line after clean up. */
export interface SourceLine {
  readonly index: number;
  readonly text: string;
  /** Whole number 0 to 100, or null. */
  readonly confidence: number | null;
  readonly box: OcrBox | null;
}

/** One visual row: one or more input lines. */
export interface Row {
  readonly text: string;
  /** Input line indexes, left to right. */
  readonly lines: readonly number[];
  /** Lowest confidence of its lines, or null. */
  readonly confidence: number | null;
  /** Left edge and height of the row, when boxes are known. */
  readonly x0: number | null;
  readonly height: number | null;
}

/** Input lines after the caps, and whether the caps cut anything. */
export interface SourceText {
  readonly lines: readonly SourceLine[];
  readonly truncated: boolean;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function boxOf(box: unknown): OcrBox | null {
  if (typeof box !== 'object' || box === null) return null;
  const b = box as Record<string, unknown>;
  const { x0, y0, x1, y1 } = b;
  if (!finite(x0) || !finite(y0) || !finite(x1) || !finite(y1)) return null;
  if (x1 < x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

function confidenceOf(value: unknown): number | null {
  if (!finite(value)) return null;
  return Math.round(Math.min(100, Math.max(0, value)));
}

/**
 * Reads the input: plain text split on line breaks, or OCR lines. Applies the caps on characters,
 * lines, and line length. Never throws, also on values of the wrong type.
 */
export function readSource(input: OcrPage | string): SourceText {
  if (typeof input === 'string') return readText(input);
  const lines: unknown = typeof input === 'object' && input !== null ? input.lines : undefined;
  return Array.isArray(lines) ? readOcrLines(lines) : { lines: [], truncated: false };
}

/** Plain text split on line breaks (`\n`, `\r\n` or `\r`), within the caps. */
function readText(input: string): SourceText {
  const out: SourceLine[] = [];
  let truncated = input.length > SCAN_TEXT_MAX_CHARS;
  const text = truncated ? input.slice(0, SCAN_TEXT_MAX_CHARS) : input;
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    const ch = text[i];
    if (i < text.length && ch !== '\n' && ch !== '\r') continue;
    if (out.length >= SCAN_TEXT_MAX_LINES) return { lines: out, truncated: true };
    const raw = text.slice(start, i);
    if (raw.length > SCAN_TEXT_MAX_LINE_LENGTH) truncated = true;
    out.push({
      index: out.length,
      text: cleanLine(raw, SCAN_TEXT_MAX_LINE_LENGTH),
      confidence: null,
      box: null,
    });
    if (ch === '\r' && text[i + 1] === '\n') i += 1;
    start = i + 1;
  }
  return { lines: out, truncated };
}

/** OCR lines of any shape, within the caps. */
function readOcrLines(lines: readonly unknown[]): SourceText {
  const out: SourceLine[] = [];
  let truncated = lines.length > SCAN_TEXT_MAX_LINES;
  const count = Math.min(lines.length, SCAN_TEXT_MAX_LINES);
  for (let i = 0; i < count; i += 1) {
    const line: unknown = lines[i];
    const record =
      typeof line === 'object' && line !== null ? (line as Record<string, unknown>) : {};
    const raw = typeof record.text === 'string' ? record.text : '';
    if (raw.length > SCAN_TEXT_MAX_LINE_LENGTH) truncated = true;
    // An OCR line may hold line breaks: they become spaces.
    out.push({
      index: i,
      text: cleanLine(raw, SCAN_TEXT_MAX_LINE_LENGTH),
      confidence: confidenceOf(record.confidence),
      box: boxOf(record.bbox),
    });
  }
  return { lines: out, truncated };
}

function lowest(values: readonly (number | null)[]): number | null {
  let low: number | null = null;
  for (const v of values) if (v !== null && (low === null || v < low)) low = v;
  return low;
}

/** Share of the narrower box that two boxes may share across and still sit side by side. */
const SIDE_OVERLAP = 0.25;

/** True when two boxes share more than a little of their width (one is over the other). */
function overlapsAcross(a: OcrBox, b: OcrBox): boolean {
  const shared = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const narrow = Math.min(a.x1 - a.x0, b.x1 - b.x0);
  return shared > narrow * SIDE_OVERLAP;
}

/**
 * Builds the visual rows. When every line with text has a box, the lines are sorted by the middle
 * of their box (top to bottom) and a line joins the current row when the height they share is at
 * least half the height of the lower of the two (the row's first line and the new line). Inside a
 * row, lines go left to right. Otherwise, each line with text is a row, in order.
 */
export function buildRows(source: readonly SourceLine[]): Row[] {
  const used = source.filter((l) => l.text !== '');
  const withBoxes = used.length > 0 && used.every((l) => l.box !== null);
  if (!withBoxes) {
    return source.map((l) => ({
      text: l.text,
      lines: [l.index],
      confidence: l.confidence,
      x0: null,
      height: null,
    }));
  }
  const sorted = [...used].sort((a, b) => {
    const ba = a.box as OcrBox;
    const bb = b.box as OcrBox;
    return ba.y0 + ba.y1 - (bb.y0 + bb.y1) || ba.x0 - bb.x0 || a.index - b.index;
  });
  const groups: SourceLine[][] = [];
  let current: SourceLine[] = [];
  let anchor: OcrBox | null = null;
  for (const line of sorted) {
    const box = line.box as OcrBox;
    if (anchor !== null) {
      const shared = Math.min(anchor.y1, box.y1) - Math.max(anchor.y0, box.y0);
      const lower = Math.min(anchor.y1 - anchor.y0, box.y1 - box.y0);
      // Two lines side by side are one row; two lines one over the other are two rows, also
      // when their boxes share height (a sloped line has a tall box).
      const beside = current.every((l) => !overlapsAcross(l.box as OcrBox, box));
      if (shared * 2 >= lower && beside) {
        current.push(line);
        continue;
      }
      groups.push(current);
    }
    current = [line];
    anchor = box;
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group) => {
    const ordered = [...group].sort(
      (a, b) => (a.box as OcrBox).x0 - (b.box as OcrBox).x0 || a.index - b.index,
    );
    const first = ordered[0]?.box as OcrBox;
    const text = ordered.map((l) => l.text).join(' ');
    return {
      // Many lines on one height are no receipt row: the joined text has the same cap.
      text:
        text.length > SCAN_TEXT_MAX_LINE_LENGTH
          ? Array.from(text).slice(0, SCAN_TEXT_MAX_LINE_LENGTH).join('')
          : text,
      lines: ordered.map((l) => l.index),
      confidence: lowest(ordered.map((l) => l.confidence)),
      x0: first.x0,
      height: first.y1 - first.y0,
    };
  });
}
