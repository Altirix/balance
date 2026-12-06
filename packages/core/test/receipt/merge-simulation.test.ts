import { describe, expect, it } from 'vitest';
import { mergeReceiptPages, readReceiptLayout, type LayoutLine } from '../../src/index';
import { sloppyCapture, type Capture, type RepeatKind } from './fixtures/sloppy-capture';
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

describe('merge of sloppy captures of a long receipt', { timeout: 600_000 }, () => {
  it.each(KINDS)('gives every line once, in order, with repeats: %s', (repeat) => {
    const { runs, passed, failures } = passRate([repeat]);
    console.log(`merge simulation ${repeat}: ${passed} of ${runs} passed`);
    if (failures.length > 0) console.log(failures.slice(0, 20).join('\n'));
    expect(runs).toBeGreaterThan(20);
    expect(failures).toEqual([]);
  });
});
