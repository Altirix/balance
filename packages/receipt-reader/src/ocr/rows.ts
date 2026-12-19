/*
 * The adapter from the read segments of the device reader (D33) to the OCR page that
 * `readReceiptLayout` reads. The detector gives segments (often one word or one column of a
 * receipt row); the segments of one printed row are joined along the row's slope, so a sloped
 * row stays one line. Pure.
 */
import { at } from '@balance/core';
import type { OcrLine, OcrPage } from '../text/types';
import { axisBox, type RotatedBox } from './geometry';

/** A read segment: its rectangle in the picture, its text and confidence (0 to 1). */
export interface ReadBox {
  readonly box: RotatedBox;
  readonly text: string;
  readonly confidence: number;
}

/** How the adapter hands the segments to the layout reader. */
export type OcrGrouping = 'segments' | 'rows';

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
      const last = at(row, row.length - 1);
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
  return rows.sort((a, b) => at(a, 0).box.cy - at(b, 0).box.cy);
}

/** Segments this short are marks beside the words: a quantity (`1x`), a tax code, a stray dot. */
const MARK_CHARS = 2;

/**
 * How sure the reader is of a row: its least sure segment, leaving out the short marks when the
 * row has longer segments. A blurred `1x` or tax code says nothing of the name and the price, and
 * the layout reader checks those marks on its own.
 */
function rowConfidence(row: readonly ReadBox[]): number {
  const words = row.filter((b) => b.text.trim().length > MARK_CHARS);
  return Math.min(...(words.length > 0 ? words : row).map((b) => b.confidence));
}

/**
 * The OCR page of `readReceiptLayout` from read segments. With `segments`, one OCR line per
 * segment (the layout reader then joins segments side by side by their boxes); with `rows`, the
 * segments of a row are joined here first (see `groupRows`), so a sloped row stays one line.
 * Confidence goes from 0..1 to 0..100; boxes are axis aligned.
 */
export function toOcrPage(boxes: readonly ReadBox[], grouping: OcrGrouping = 'rows'): OcrPage {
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
      confidence: rowConfidence(row) * 100,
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
