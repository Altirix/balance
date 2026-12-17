import { describe, expect, it } from 'vitest';
import { readBillFile } from '../src/features/bill-check/read';
import type { PdfDeps, PdfDocument } from '../src/features/scan/pdf/read';

/*
 * A bill PDF to its lines (17 Dec, Check the bill): the text layer of each page, through the
 * bill reader. A fake PDF library gives one made-up page of text runs.
 */

/** A page of 600 by 800 points with one text run per row, at 12 pt. */
function fakePdf(rows: readonly [string, number, number][]): PdfDeps {
  const doc: PdfDocument = {
    pageCount: 1,
    page: () =>
      Promise.resolve({
        facts: { chars: 100, width: 600, height: 800, pictures: [] },
        items: rows.map(([str, x, y]) => ({
          str,
          transform: [12, 0, 0, 12, x, 800 - y],
          width: str.length * 6,
        })),
        rotate: 0,
        viewport: (scale: number) => ({
          transform: [scale, 0, 0, -scale, 0, 800 * scale],
          width: 600 * scale,
          height: 800 * scale,
        }),
      }),
    render: () => Promise.reject(new Error('not drawn')),
    picture: () => Promise.resolve(null),
    close: () => Promise.resolve(),
  };
  return {
    open: () => Promise.resolve(doc),
    encode: () => Promise.reject(new Error('no')),
  } as unknown as PdfDeps;
}

const pdf = (name = 'bill.pdf') => new File(['%PDF'], name, { type: 'application/pdf' });

describe('reading a bill PDF', () => {
  it('reads the lines of the text layer', async () => {
    const deps = fakePdf([
      ['Water bill', 40, 40],
      ['1 Jan 2026 to 30 Jun 2026', 40, 70],
      ['Standing charge', 40, 120],
      ['£12.67', 480, 120],
      ['Water used', 40, 150],
      ['£42.88', 480, 150],
      ['Total charges', 40, 180],
      ['£55.55', 480, 180],
    ]);
    const result = await readBillFile(pdf(), deps);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.reading.check).toBe('adds-up');
    expect(result.reading.lines.map((l) => [l.label, l.amount, l.from, l.to])).toEqual([
      ['Standing charge', 1267, '2026-01-01', '2026-06-30'],
      ['Water used', 4288, '2026-01-01', '2026-06-30'],
    ]);
  });

  it('turns down a file that is not a PDF, and a PDF with no lines', async () => {
    const photo = new File(['x'], 'bill.jpg', { type: 'image/jpeg' });
    expect(await readBillFile(photo, fakePdf([]))).toEqual({ kind: 'failed', reason: 'not_pdf' });
    expect(await readBillFile(pdf(), fakePdf([['Hello', 40, 40]]))).toEqual({
      kind: 'failed',
      reason: 'no_text',
    });
  });
});
