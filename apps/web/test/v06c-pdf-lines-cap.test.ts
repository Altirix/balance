import { PDF_PAGE_MAX_CELLS, type PdfTextItem } from '@balance/receipt-reader';
import { describe, expect, it } from 'vitest';
import { pageLines } from '../src/features/attachments/pdf-lines';

/*
 * Review IP-2: the magnifier's whole lines of a PDF attachment are made on the page's thread when
 * a member opens the expense. A PDF of 1.5 kB can hold 40,000 text lines, and joining them into
 * rows compares lines pairwise: the work is capped like the bill reader's rows.
 */

const WIDTH = 595;

/** `count` one-letter lines down a page `height` points tall, as pdf.js gives its text layer. */
function manyLines(count: number, height: number): PdfTextItem[] {
  const step = height / (count + 1);
  return Array.from({ length: count }, (_, i) => ({
    str: 'x',
    transform: [1, 0, 0, 1, 10, height - (i + 1) * step] as const,
    width: 0.5,
    height: 1,
  }));
}

describe('whole lines of a crafted PDF page (IP-2)', () => {
  it('reads at most the bill reader cap of lines, quickly', () => {
    // Lines 2 points apart, so none share a row.
    const height = 80_000;
    const start = performance.now();
    const lines = pageLines(manyLines(40_000, height), [1, 0, 0, -1, 0, height], WIDTH, height);
    const ms = performance.now() - start;
    expect(lines.length).toBeLessThanOrEqual(PDF_PAGE_MAX_CELLS);
    expect(lines.length).toBeGreaterThan(0);
    // Before the cap this took about 5 seconds; with it, well under one.
    expect(ms).toBeLessThan(3_000);
  });

  it('still gives every line of an ordinary page', () => {
    const height = 842;
    const lines = pageLines(manyLines(60, height), [1, 0, 0, -1, 0, height], WIDTH, height);
    expect(lines).toHaveLength(60);
  });
});
