import { describe, expect, it } from 'vitest';
import { mergeReceiptPages, readReceiptLayout, type LayoutLine } from '../../src/index';
import { sloppyCapture, type Capture, type RepeatKind } from './fixtures/sloppy-capture';
import { syntheticPages } from './fixtures/uk-warehouse-pages';
import type { TruthLine } from './fixtures/uk-warehouse-pages';

/*
 * Simulation of sloppy captures of a long receipt (04 Algorithms 3.10). No phone is needed: the
 * synthetic warehouse receipt is cut into windows with any overlap, out of order, repeated, after
 * a step back, with light OCR noise, and the merge must give the receipt's lines exactly once, in
 * order, and agree with its printed count and total. Every seed is fixed.
 */

const GBP = { currency: 'GBP', locale: 'en' } as const;

/** True when a merged line is the truth line (a misread kept as the second reading counts). */
function same(got: LayoutLine, want: TruthLine): boolean {
  const amount = got.lineMinor === want.lineMinor || got.altLineMinor === want.lineMinor;
  // An item number misread by one digit in the only clean-looking reading is still the line:
  // this test is about lines lost or read twice, not about the vote of two readings.
  const number =
    got.itemNumber === null ||
    (got.itemNumber.length === want.itemNumber.length &&
      [...got.itemNumber].filter((c, i) => c !== want.itemNumber[i]).length <= 1);
  return amount && number;
}

/** Why a merge of a capture is wrong, or null when it is right. */
export function judge(capture: Capture): string | null {
  const read = capture.pages.map((p, i) => readReceiptLayout(p, GBP, i));
  const merged = mergeReceiptPages(read, GBP);
  const want = capture.truth.lines;
  const got = merged.lines;
  if (got.length !== want.length) return `${got.length} lines, want ${want.length}`;
  for (let i = 0; i < want.length; i += 1) {
    if (!same(got[i] as LayoutLine, want[i] as TruthLine)) return `line ${i} differs`;
  }
  const items = merged.checks.find((c) => c.name === 'items_sold');
  const total = merged.checks.find((c) => c.name === 'total');
  if (items !== undefined && !items.ok) return 'item count disagrees';
  if (total !== undefined && !total.ok) return 'total disagrees';
  return null;
}

/** Seeds of the fixed set. */
const SEEDS = Array.from({ length: 100 }, (_v, i) => i + 1);
const KINDS: readonly RepeatKind[] = ['none', 'adjacent', 'far'];

/** Pass rate of the merge over the fixed seeds, of the captures that cover every line. */
export function passRate(kinds: readonly RepeatKind[] = KINDS, seeds = SEEDS) {
  let runs = 0;
  let passed = 0;
  const failures: string[] = [];
  for (const repeat of kinds) {
    for (const seed of seeds) {
      const capture = sloppyCapture(seed, { repeat });
      if (!capture.covered) continue;
      runs += 1;
      const why = judge(capture);
      if (why === null) passed += 1;
      else failures.push(`${repeat}#${seed} [${capture.tags.join(',')}] ${why}`);
    }
  }
  return { runs, passed, failures };
}

/*
 * Pass rates on this fixed set (100 seeds of each kind, the captures that show every line):
 * the earlier merge, which joined photos only where the bottom of one overlapped the top of
 * the next, passed 28 of 77, 25 of 78, and 26 of 83 (33 percent). The sequence alignment passes
 * 77 of 77, 76 of 78, and 79 of 83 (97 percent). What is left: two photos swapped that share no
 * line (no merge can tell their order), a line whose sign was misread in one photo, and a copy
 * far below a line put next to the wrong one of two equal lines (the totals agree either way).
 */
const MIN_PASS: Readonly<Record<RepeatKind, number>> = { none: 0.97, adjacent: 0.95, far: 0.93 };

describe('merge of sloppy captures of a long receipt', { timeout: 600_000 }, () => {
  it.each(KINDS)('gives every line once, in order, with repeats: %s', (repeat) => {
    const { runs, passed, failures } = passRate([repeat]);
    console.log(`merge simulation ${repeat}: ${passed} of ${runs} passed`);
    if (failures.length > 0) console.log(failures.join('\n'));
    expect(runs).toBeGreaterThan(70);
    expect(passed / runs).toBeGreaterThanOrEqual(MIN_PASS[repeat]);
  });
});

describe('merge of the 7 synthetic photos taken sloppily', () => {
  const photos = syntheticPages().map((p, i) => readReceiptLayout(p, GBP, i));
  const take = (order: readonly number[]) =>
    mergeReceiptPages(
      order.map((k) => photos[k - 1] as (typeof photos)[number]),
      GBP,
    );
  const clean = take([1, 2, 3, 4, 5, 6, 7]);

  it.each([
    ['a repeated photo', [1, 2, 2, 3, 4, 5, 6, 7]],
    ['repeats and a swap', [1, 2, 2, 3, 5, 4, 4, 6, 7]],
    ['out of order and the last twice', [1, 3, 2, 4, 6, 5, 7, 7]],
    ['bottom first', [7, 6, 5, 4, 3, 2, 1]],
    ['a step back to an earlier photo', [1, 2, 3, 2, 4, 5, 6, 7]],
    ['every photo twice', [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7]],
  ])('gives the same lines with %s', (_name, order) => {
    const merged = take(order);
    expect(merged.lines.map((l) => [l.itemNumber, l.lineMinor])).toEqual(
      clean.lines.map((l) => [l.itemNumber, l.lineMinor]),
    );
    expect(merged.checks.every((c) => c.ok)).toBe(true);
  });

  it('notes a photo that adds nothing', () => {
    const merged = take([1, 2, 3, 4, 4, 5, 6, 7]);
    const note = merged.warnings.find((w) => w.code === 'page_redundant');
    expect(note?.pages?.length).toBe(1);
    expect(note?.message).toMatch(/^Photo [45] shows no line that the other photos do not show/);
  });
});

describe('merge of photos with equal lines', () => {
  const ROW = (n: number, price: string) => [`ITEM ${n} NAME`, `10000${n} 1x ${price} ${price} Z`];
  const page = (rows: string[][], id: number, end: string[] = []) =>
    readReceiptLayout([...rows.flat(), ...end].join('\n'), GBP, id);
  const A = ROW(1, '1.10');
  const B = ROW(2, '2.20');
  const C = ROW(3, '3.30');
  const D = ROW(4, '4.40');
  const E = ROW(5, '5.50');

  it('keeps an item bought twice in a row when two photos meet on it', () => {
    // The receipt: A B B C D, 5 items, 14.30. The first photo ends on the first B, the second
    // starts on the second B: one line each, equal, at the seam.
    const end = ['TOTAL 14.30', 'TOTAL NUMBER OF ITEMS SOLD = 5'];
    const merged = mergeReceiptPages([page([A, B], 0), page([B, C, D], 1, end)], GBP);
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([110, 220, 220, 330, 440]);
    expect(merged.checks.every((c) => c.ok)).toBe(true);
    // Said, so the member checks it.
    expect(merged.warnings.map((w) => w.code)).toContain('seam_line_kept');
  });

  it('reads one line where two photos meet on it when the numbers say so', () => {
    const end = ['TOTAL 12.10', 'TOTAL NUMBER OF ITEMS SOLD = 4'];
    const merged = mergeReceiptPages([page([A, B], 0), page([B, C, D], 1, end)], GBP);
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([110, 220, 330, 440]);
    expect(merged.checks.every((c) => c.ok)).toBe(true);
    expect(merged.warnings.map((w) => w.code)).not.toContain('seam_line_split');
  });

  it('keeps an item bought again far below', () => {
    const end = ['TOTAL 17.60', 'TOTAL NUMBER OF ITEMS SOLD = 6'];
    const merged = mergeReceiptPages([page([A, B, C, D], 0), page([C, D, A, E], 1, end)], GBP);
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([110, 220, 330, 440, 110, 550]);
  });

  it('places a photo inside another and a photo two places back', () => {
    const merged = mergeReceiptPages(
      [page([A, B, C, D], 0), page([B, C], 1), page([D, E], 2), page([C, D, E], 3)],
      GBP,
    );
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([110, 220, 330, 440, 550]);
    expect(merged.warnings.map((w) => w.code)).not.toContain('pages_not_overlapping');
  });

  it('with no printed numbers, keeps the lines and says the join is not sure', () => {
    const merged = mergeReceiptPages([page([A, B], 0), page([B, C], 1)], GBP);
    expect(merged.lines.map((l) => l.lineMinor)).toEqual([110, 220, 220, 330]);
    const codes = merged.warnings.map((w) => w.code);
    expect(codes).toContain('pages_not_overlapping');
    expect(codes).toContain('seam_line_kept');
  });
});
