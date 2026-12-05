import type { ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { draftToLayout, splitItemNumber } from '../src/draft-layout';
import { scoreLines, scoreTotals, type ReceiptTruth } from '../src/receipt-truth';

const draft: ScanDraft = {
  currency: 'GBP',
  items: [
    { name: '1111 KS BUTTER', quantity: 1, unit_minor: 500, line_minor: 500, tax_code: 'Z' },
    {
      name: 'DISHWASHER TABS 2222',
      quantity: 1,
      unit_minor: 1299,
      line_minor: 1299,
      tax_code: 'A',
      coupon_minor: 300,
    },
  ],
  tax_minor: 167,
  tax_included: true,
  tip_minor: 0,
  discount_minor: 0,
  total_minor: 1499,
  tax_groups: [{ code: 'A', rate: '20', net_minor: 832, tax_minor: 167 }],
  item_count: 2,
  savings_minor: 300,
};

const truth: ReceiptTruth = {
  currency: 'GBP',
  lines: [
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
      name: 'DISHWASHER TABS',
      itemNumber: '2222',
      quantity: 1,
      unitMinor: 300,
      lineMinor: -300,
      taxCode: 'A',
      discountOf: 1,
    },
  ],
  totals: {
    totalMinor: 1499,
    totalExclMinor: 1332,
    taxMinor: 167,
    itemsSold: 2,
    savingsMinor: 300,
    couponCount: 1,
    pricesIncludeTax: true,
    taxGroups: [{ code: 'A', netMinor: 832, taxMinor: 167 }],
  },
};

describe('splitItemNumber', () => {
  it('splits a number before or after the name, and leaves other names alone', () => {
    expect(splitItemNumber('1111 KS BUTTER')).toEqual({ name: 'KS BUTTER', itemNumber: '1111' });
    expect(splitItemNumber('TABS 2222')).toEqual({ name: 'TABS', itemNumber: '2222' });
    expect(splitItemNumber('MILK 2L')).toEqual({ name: 'MILK 2L', itemNumber: null });
    expect(splitItemNumber('BOX 123')).toEqual({ name: 'BOX 123', itemNumber: null });
  });
});

describe('draftToLayout', () => {
  it('puts a coupon line after its item, linked to it, with a negative amount', () => {
    const { lines } = draftToLayout(draft);
    expect(lines.map((l) => [l.name, l.itemNumber, l.lineMinor, l.discountOf])).toEqual([
      ['KS BUTTER', '1111', 500, null],
      ['DISHWASHER TABS', '2222', 1299, null],
      ['DISHWASHER TABS', '2222', -300, 1],
    ]);
  });

  it('gives the totals block, with the total before tax as total minus tax', () => {
    const { totals, pricesIncludeTax } = draftToLayout(draft);
    expect(totals).toMatchObject({
      totalMinor: 1499,
      totalExclMinor: 1332,
      taxMinor: 167,
      itemsSold: 2,
      savingsMinor: 300,
      couponCount: 1,
    });
    expect(totals.taxGroups[0]).toMatchObject({ code: 'A', rateBasisPoints: 2000 });
    expect(pricesIncludeTax).toBe(true);
  });

  it('scores a perfect draft as perfect with the reader metrics', () => {
    const { lines, totals } = draftToLayout(draft);
    const score = scoreLines(lines, truth.lines);
    expect(score).toMatchObject({ found: 3, names: 3, prices: 3, numbers: 3, codes: 3 });
    expect(score.coupons).toBe(1);
    expect(score.extra).toBe(0);
    expect(Object.values(scoreTotals(totals, truth.totals)).every(Boolean)).toBe(true);
  });

  it('has no total before tax when the total was not read', () => {
    expect(draftToLayout({ ...draft, total_minor: null }).totals.totalExclMinor).toBeNull();
  });
});
