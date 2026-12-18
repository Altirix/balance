import { describe, expect, it } from 'vitest';
import { billRows, readBill } from '../src/text/bill';
import type { OcrLine } from '../src/text/types';

/*
 * The bill reader reads the text layer of any PDF the member picks (0.6 security review): a
 * crafted file must not make it run for minutes or throw. The time bounds are generous (the
 * reads take milliseconds; before the fixes they took tens of seconds).
 */

function timed<T>(read: () => T): { result: T; ms: number } {
  const start = performance.now();
  const result = read();
  return { result, ms: performance.now() - start };
}

const PERIOD = 'Period 1st Jan 2026 - 31st Jan 2026';

describe('bill reader on hostile text (0.6)', () => {
  it('tries every total against the lines above it in linear time', () => {
    // 1,000 charges and 1,000 totals that never add up: each total tries every start.
    const texts = [
      PERIOD,
      ...Array.from({ length: 1_000 }, (_, i) => `Item ${String(i)}   £1.0${String(i % 10)}`),
      ...Array.from({ length: 1_000 }, () => 'Total   £0.01'),
    ];

    const { result, ms } = timed(() => readBill(texts));

    expect(result.check).toBe('differs');
    expect(result.lines).toHaveLength(1_000);
    expect(ms).toBeLessThan(5_000);
  });

  it('tries every balance against the lines above it in linear time', () => {
    const texts = [
      PERIOD,
      ...Array.from({ length: 1_000 }, (_, i) => [
        `Item ${String(i)}   £1.0${String(i % 10)}`,
        `Balance   £0.0${String(i % 7)}`,
        'Direct Debit   £0.03',
      ]).flat(),
    ];

    const { ms } = timed(() => readBill(texts));

    expect(ms).toBeLessThan(5_000);
  });

  it('still finds the group that adds up after many totals that do not', () => {
    const texts = [
      PERIOD,
      'Electricity   £40.00',
      'Gas   £20.00',
      ...Array.from({ length: 500 }, () => 'Total   £0.01'),
      'Total   £60.00',
    ];

    const result = readBill(texts);

    expect(result.check).toBe('adds-up');
    expect(result.total).toBe(6_000);
    expect(result.lines.map((l) => l.amount)).toEqual([4_000, 2_000]);
  });

  it('reads a line with a long run of spaces quickly and labels it', () => {
    const text = `Electricity${' '.repeat(900)}1st Jan 2026  to  31st Jan 2026   £12.32`;

    const { result, ms } = timed(() => readBill([text]));

    expect(ms).toBeLessThan(2_000);
    expect(result.lines).toEqual([
      expect.objectContaining({ kind: 'charge', amount: 1_232, label: 'Electricity' }),
    ]);
  });

  it('cuts a line of millions of characters instead of scanning it', () => {
    const text = `Electricity${' '.repeat(2_000_000)}x £1.00`;

    const { ms } = timed(() => readBill([text, text]));

    expect(ms).toBeLessThan(2_000);
  });

  it('does not throw on hundreds of thousands of dates', () => {
    const texts = Array.from({ length: 5_000 }, () => '1/1/2026 '.repeat(100));

    expect(() => readBill(texts)).not.toThrow();
  });

  it('reads at most 5,000 lines of a bill', () => {
    const filler = Array.from({ length: 5_000 }, () => 'Terms and conditions apply');

    const result = readBill([...filler, PERIOD, 'Electricity   £12.32']);

    expect(result.lines).toEqual([]);
    expect(result.period).toBeNull();
  });

  it('puts a page of 100,000 cells into rows quickly', () => {
    const lines: OcrLine[] = Array.from({ length: 100_000 }, (_, i) => ({
      text: `side note number ${String(i)} with some words`,
      confidence: 100,
      bbox: { x0: 600, y0: i * 3, x1: 900, y1: i * 3 + 2 },
    }));

    const { result, ms } = timed(() => billRows({ lines, width: 1_000, height: 300_000 }));

    expect(ms).toBeLessThan(5_000);
    expect(result.length).toBeLessThanOrEqual(2_000);
  });
});
