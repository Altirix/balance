import { describe, expect, it } from 'vitest';
import { moneyFixes, rawQuality } from '../src/bakeoff-score';
import type { TruthLine } from '../src/receipt-truth';

describe('bake-off scores', () => {
  const truth: TruthLine[] = [
    {
      name: 'KS BUTTER',
      itemNumber: '1111',
      quantity: 1,
      unitMinor: 500,
      lineMinor: 500,
      taxCode: 'Z',
    },
    {
      name: '',
      itemNumber: '2222',
      quantity: 1,
      unitMinor: 100,
      lineMinor: -100,
      taxCode: 'Z',
      discountOf: 0,
    },
  ];

  it('finds truth amounts, numbers, and names in the engine text', () => {
    const q = rawQuality(
      [
        {
          lines: [{ text: 'KS BUTTER' }, { text: '1111 1x 5.00 5.00 Z' }, { text: '2222 1.00-Z' }],
        },
      ],
      truth,
    );
    expect(q).toMatchObject({ amounts: 2, numbers: 2, names: 1, namesExpected: 1, rows: 3 });
    expect(rawQuality([{ lines: [{ text: '15.00 11111' }] }], truth).amounts).toBe(0);
  });

  it('counts the edits that change money', () => {
    const line = (lineMinor: number, discountOf: number | null) => ({
      name: 'X',
      itemNumber: null,
      quantity: 1,
      unitMinor: null,
      lineMinor,
      altLineMinor: null,
      taxCode: 'Z',
      discountOf,
      confidence: null,
      sourceLines: [0],
      page: 0,
      doubtful: false,
    });
    const fixes = moneyFixes(
      [line(510, null), line(-100, null), line(300, null)],
      truth,
      [0, 1, -1],
    );
    expect(fixes).toEqual({
      missing: 0,
      wrongAmount: 1,
      extra: 1,
      unlinkedCoupons: 1,
      total: 3,
      wrongCode: 0,
    });
  });
});
