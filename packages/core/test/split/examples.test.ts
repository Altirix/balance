import { describe, expect, it } from 'vitest';
import { computeShares, splitAmongPayers, validatePayerLines } from '../../src/index';
import { equalSplit, exactSplit, mid, percentSplitOf, weightSplitOf } from './helpers';

const context = { memberIds: ['A', 'B', 'C'] };

function amounts(lines: readonly { member_id: string; amount: number }[]): number[] {
  return lines.map((l) => l.amount);
}

describe('section 2.4 worked examples', () => {
  it('1 USD 10000 equal A, B, C gives 3334, 3333, 3333 (tie to A)', () => {
    expect(amounts(computeShares(10000, equalSplit(['A', 'B', 'C']), context))).toEqual([
      3334, 3333, 3333,
    ]);
  });

  it('2 JPY 1000 equal A, B, C gives 334, 333, 333', () => {
    expect(amounts(computeShares(1000, equalSplit(['A', 'B', 'C']), context))).toEqual([
      334, 333, 333,
    ]);
  });

  it('3 KWD 10000 equal A, B, C gives 3334, 3333, 3333', () => {
    expect(amounts(computeShares(10000, equalSplit(['A', 'B', 'C']), context))).toEqual([
      3334, 3333, 3333,
    ]);
  });

  it('4 GBP 125000 percent 4000, 6000 gives 50000, 75000', () => {
    const split = percentSplitOf([
      ['A', 4000],
      ['B', 6000],
    ]);
    expect(amounts(computeShares(125000, split, context))).toEqual([50000, 75000]);
  });

  it('5 GBP 125001 percent 4000, 6000 gives 50000, 75001 (B has the larger remainder)', () => {
    const split = percentSplitOf([
      ['A', 4000],
      ['B', 6000],
    ]);
    expect(amounts(computeShares(125001, split, context))).toEqual([50000, 75001]);
  });

  it('6 EUR 9999 percent 5000, 2500, 2500 gives 4999, 2500, 2500', () => {
    const split = percentSplitOf([
      ['A', 5000],
      ['B', 2500],
      ['C', 2500],
    ]);
    expect(amounts(computeShares(9999, split, context))).toEqual([4999, 2500, 2500]);
  });

  it('7 EUR 10000 weight 2000, 1000, 1000 gives 5000, 2500, 2500', () => {
    const split = weightSplitOf([
      ['A', 2000],
      ['B', 1000],
      ['C', 1000],
    ]);
    expect(amounts(computeShares(10000, split, context))).toEqual([5000, 2500, 2500]);
  });

  it('8 EUR 10000 exact 4000, 3500, 2500 gives 4000, 3500, 2500', () => {
    const split = exactSplit([
      ['A', 4000],
      ['B', 3500],
      ['C', 2500],
    ]);
    expect(amounts(computeShares(10000, split, context))).toEqual([4000, 3500, 2500]);
  });

  it('9 USD -10000 equal refund gives -3334, -3333, -3333', () => {
    expect(amounts(computeShares(-10000, equalSplit(['A', 'B', 'C']), context))).toEqual([
      -3334, -3333, -3333,
    ]);
  });

  it('returns member IDs with the shares, in member ID order', () => {
    expect(computeShares(10000, equalSplit(['C', 'A', 'B']), context)).toEqual([
      { member_id: 'A', amount: 3334 },
      { member_id: 'B', amount: 3333 },
      { member_id: 'C', amount: 3333 },
    ]);
  });
});

describe('section 2.5 multiple payers', () => {
  it('dinner GBP 90.00: A paid 6000, B paid 3000, equal A, B, C gives +3000, 0, -3000', () => {
    const payers = validatePayerLines(
      9000,
      [
        { member_id: mid('A'), amount: 6000 },
        { member_id: mid('B'), amount: 3000 },
      ],
      context,
    );
    const shares = computeShares(9000, equalSplit(['A', 'B', 'C']), context);
    expect(amounts(shares)).toEqual([3000, 3000, 3000]);
    const paid = new Map(payers.map((p) => [p.member_id as string, p.amount]));
    const effect = shares.map((s) => (paid.get(s.member_id) ?? 0) - s.amount);
    expect(effect).toEqual([3000, 0, -3000]);
    expect(effect.reduce((a, b) => a + b, 0)).toBe(0);
    expect(amounts(payers).reduce((a, b) => a + b, 0)).toBe(9000);
  });

  it('split equally among payers A, B on 90.01 gives 4501, 4500', () => {
    expect(splitAmongPayers(9001, [mid('A'), mid('B')], context)).toEqual([
      { member_id: 'A', amount: 4501 },
      { member_id: 'B', amount: 4500 },
    ]);
  });

  it('a payer need not be a participant', () => {
    const payers = validatePayerLines(9000, [{ member_id: mid('C'), amount: 9000 }], context);
    const shares = computeShares(9000, equalSplit(['A', 'B']), context);
    expect(payers).toHaveLength(1);
    expect(amounts(shares)).toEqual([4500, 4500]);
  });
});

describe('section 2.6 refunds', () => {
  it('the refund of example 1 cancels it exactly', () => {
    const split = equalSplit(['A', 'B', 'C']);
    const original = computeShares(10000, split, context);
    const refund = computeShares(-10000, split, context);
    expect(original.map((s, i) => s.amount + (refund[i]?.amount ?? 0))).toEqual([0, 0, 0]);
  });

  it('the member who received the refund money is the payer, with a negative line', () => {
    expect(validatePayerLines(-10000, [{ member_id: mid('A'), amount: -10000 }], context)).toEqual([
      { member_id: 'A', amount: -10000 },
    ]);
    expect(splitAmongPayers(-9001, [mid('B'), mid('A')], context)).toEqual([
      { member_id: 'A', amount: -4501 },
      { member_id: 'B', amount: -4500 },
    ]);
  });
});
