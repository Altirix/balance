import type { Split } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { computeShares, splitAmongPayers, validatePayerLines } from '../../src/index';
import { equalSplit, exactSplit, mid, percentSplitOf, weightSplitOf } from './helpers';

const context = { memberIds: ['A', 'B', 'C'] };

function amounts(lines: readonly { member_id: string; amount: number }[]): number[] {
  return lines.map((l) => l.amount);
}

describe('section 2.4 worked examples', () => {
  const ABC = ['A', 'B', 'C'];
  it.each<[string, number, Split, number[]]>([
    ['1 USD equal (tie to A)', 10000, equalSplit(ABC), [3334, 3333, 3333]],
    ['2 JPY equal', 1000, equalSplit(ABC), [334, 333, 333]],
    ['3 KWD equal', 10000, equalSplit(ABC), [3334, 3333, 3333]],
    [
      '4 GBP percent',
      125000,
      percentSplitOf([
        ['A', 4000],
        ['B', 6000],
      ]),
      [50000, 75000],
    ],
    // B has the larger remainder.
    [
      '5 GBP percent',
      125001,
      percentSplitOf([
        ['A', 4000],
        ['B', 6000],
      ]),
      [50000, 75001],
    ],
    [
      '6 EUR percent',
      9999,
      percentSplitOf([
        ['A', 5000],
        ['B', 2500],
        ['C', 2500],
      ]),
      [4999, 2500, 2500],
    ],
    [
      '7 EUR weight',
      10000,
      weightSplitOf([
        ['A', 2000],
        ['B', 1000],
        ['C', 1000],
      ]),
      [5000, 2500, 2500],
    ],
    [
      '8 EUR exact',
      10000,
      exactSplit([
        ['A', 4000],
        ['B', 3500],
        ['C', 2500],
      ]),
      [4000, 3500, 2500],
    ],
    ['9 USD equal refund', -10000, equalSplit(ABC), [-3334, -3333, -3333]],
  ])('example %s', (_name, total, split, expected) => {
    expect(amounts(computeShares(total, split, context))).toEqual(expected);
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
