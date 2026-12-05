import type { LayoutLine } from '@balance/core';
import { describe, expect, it } from 'vitest';
import {
  alignToTruth,
  formatChecks,
  nameKey,
  scoreLines,
  scoreTotals,
  type ReceiptTruth,
  type TruthLine,
} from '../src/receipt-truth';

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
    name: 'DISHWASHER TABS',
    itemNumber: '2222',
    quantity: 1,
    unitMinor: 1299,
    lineMinor: 1299,
    taxCode: 'A',
  },
  {
    name: '',
    itemNumber: '3333',
    quantity: 1,
    unitMinor: 300,
    lineMinor: -300,
    taxCode: 'A',
    discountOf: 1,
  },
  {
    name: 'BANANAS',
    itemNumber: '4444',
    quantity: 1,
    unitMinor: 129,
    lineMinor: 129,
    taxCode: 'Z',
  },
];

function read(t: TruthLine, over: Partial<LayoutLine> = {}): LayoutLine {
  return {
    name: t.name,
    itemNumber: t.itemNumber,
    quantity: t.quantity,
    unitMinor: t.unitMinor,
    lineMinor: t.lineMinor,
    altLineMinor: null,
    taxCode: t.taxCode,
    discountOf: t.discountOf ?? null,
    confidence: null,
    sourceLines: [],
    page: 0,
    doubtful: false,
    ...over,
  };
}

describe('receipt truth scoring', () => {
  it('keys names on letters and digits', () => {
    expect(nameKey('ks  butter.')).toBe('KSBUTTER');
  });

  it('aligns read lines in order and leaves noise unmatched', () => {
    const lines = [
      read(truth[1] as TruthLine),
      read({ ...(truth[0] as TruthLine), name: 'XXXX', itemNumber: '9', lineMinor: 7 }),
      read(truth[3] as TruthLine),
    ];
    expect(alignToTruth(lines, truth)).toEqual([1, -1, 3]);
  });

  it('counts fields, coupons, extras, and the span of one photo', () => {
    const lines = [
      read(truth[1] as TruthLine, { taxCode: null }),
      read(truth[2] as TruthLine, { discountOf: 0 }),
      read(truth[3] as TruthLine, { name: 'BANANA5' }),
    ];
    const s = scoreLines(lines, truth, true);
    expect(s).toMatchObject({
      read: 3,
      expected: 3,
      found: 3,
      names: 2,
      prices: 3,
      codes: 2,
      coupons: 1,
      couponsExpected: 1,
      extra: 0,
    });
    expect(scoreLines(lines, truth).expected).toBe(4);
  });

  it('scores the totals and prints the checks', () => {
    const t: ReceiptTruth['totals'] = {
      totalMinor: 1900,
      totalExclMinor: 1628,
      taxMinor: 272,
      itemsSold: 3,
      savingsMinor: 300,
      couponCount: 1,
      pricesIncludeTax: false,
      taxGroups: [{ code: 'A', netMinor: 999, taxMinor: 272 }],
    };
    const got = scoreTotals(
      {
        totalMinor: 1900,
        totalExclMinor: null,
        taxMinor: 272,
        paymentMinor: null,
        itemsSold: 4,
        savingsMinor: 300,
        couponCount: 1,
        taxGroups: [
          { code: 'A', rateBasisPoints: 2000, netMinor: 999, taxMinor: 272, grossMinor: null },
        ],
      },
      t,
    );
    expect(got).toEqual({
      total: true,
      totalExcl: false,
      tax: true,
      itemsSold: false,
      savings: true,
      coupons: true,
      taxTable: true,
    });
    expect(
      formatChecks([
        { name: 'items_sold', expected: 3, actual: 3, ok: true },
        { name: 'tax_group', taxCode: 'A', expected: 999, actual: 899, ok: false },
      ]),
    ).toBe('items_sold ok, tax_group:A 899!=999');
  });
});
