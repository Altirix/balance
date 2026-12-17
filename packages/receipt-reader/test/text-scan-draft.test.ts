import { describe, expect, it } from 'vitest';
import { receiptComputedTotal, receiptDraftFromScan } from '@balance/core';
import {
  layoutScanDraft,
  mergeReceiptPages,
  readReceiptLayout,
  type LayoutLine,
  type LayoutTotals,
  EMPTY_TOTALS,
} from '../src/index';
import { KIND, uid } from '../../core/test/projection/builders';
import { COSTCO_UK_LINES, COSTCO_UK_SUMMARY } from '../../core/test/receipt/costco-uk';
import { receiptText, syntheticPages } from './fixtures/uk-warehouse-pages';

const GBP = { currency: 'GBP', locale: 'en' } as const;

function ids() {
  let n = 0;
  return () => uid(KIND.item, ++n);
}

/** The draft items the receipt should give: each item with the coupons printed under it. */
function expectedItems() {
  const out: { name: string; line_minor: number; coupon_minor?: number; tax_code?: string }[] = [];
  for (const [name, amount, code] of COSTCO_UK_LINES) {
    const last = out[out.length - 1];
    if (amount < 0 && last !== undefined) {
      last.coupon_minor = (last.coupon_minor ?? 0) - amount;
      continue;
    }
    out.push({ name, line_minor: amount, ...(code === null ? {} : { tax_code: code }) });
  }
  return out;
}

function line(
  lineMinor: number,
  taxCode: string | null,
  extra: Partial<LayoutLine> = {},
): LayoutLine {
  return {
    name: 'ITEM',
    itemNumber: null,
    quantity: 1,
    unitMinor: null,
    lineMinor,
    altLineMinor: null,
    taxCode,
    discountOf: null,
    confidence: null,
    sourceLines: [],
    page: 0,
    doubtful: false,
    ...extra,
  };
}

function totals(over: Partial<LayoutTotals>): LayoutTotals {
  return {
    ...EMPTY_TOTALS,
    ...over,
  };
}

describe('layoutScanDraft on the merge of 7 synthetic photos', () => {
  const merged = mergeReceiptPages(
    syntheticPages().map((p, i) => readReceiptLayout(p, GBP, i)),
    GBP,
  );
  const result = layoutScanDraft(merged, GBP);
  const { draft } = result;

  it('gives the list prices, coupons on their items, and the codes', () => {
    const want = expectedItems().map((w, i) =>
      // The eggs code is cut off in the photos: the table settles it.
      i === 37 ? { ...w, tax_code: 'Z' } : w,
    );
    expect(
      draft.items.map((i) => ({
        name: i.name,
        line_minor: i.line_minor,
        ...(i.coupon_minor === undefined ? {} : { coupon_minor: i.coupon_minor }),
        ...(i.tax_code === undefined ? {} : { tax_code: i.tax_code }),
      })),
    ).toEqual(want);
    expect(draft.items[37]?.name).toBe('MEDIUM EGGS 5 DZN');
    expect(draft.discount_minor).toBe(0);
  });

  it('gives the tax table, the mode, the paid total, the count, and the savings', () => {
    expect(draft.tax_groups).toEqual(
      COSTCO_UK_SUMMARY.map((g) => ({ ...g, rate: g.rate === '20.00' ? '20' : '0' })),
    );
    expect(draft.tax_included).toBe(false);
    expect(draft.tax_minor).toBe(3274);
    expect(draft.total_minor).toBe(45475);
    expect(draft.item_count).toBe(45);
    expect(draft.savings_minor).toBe(5000);
  });

  it('warns only that the eggs code was inferred, and keeps the seam warnings apart', () => {
    expect(result.warnings).toEqual([{ code: 'tax_code_inferred', index: 37 }]);
    expect(result.mergeWarnings.map((w) => w.code)).toContain('seam_line_dropped');
    expect(result.mergeWarnings.map((w) => w.code)).not.toContain('tax_code_repaired');
  });

  it('becomes a receipt draft whose sum is the amount paid', () => {
    const receipt = receiptDraftFromScan(draft, { newItemId: ids(), negativeLines: 'coupons' });
    expect(receipt.statedTotal).toBe(45475);
    expect(receiptComputedTotal(receipt)).toBe(45475);
    expect(receipt.tax_groups).toEqual([
      { code: 'A', rate: '20', amount: 3274 },
      { code: 'Z', rate: '0', amount: 0 },
    ]);
  });

  it('maps each item to the lines it came from', () => {
    expect(result.item_lines).toHaveLength(45);
    expect(result.item_lines[2]).toEqual([2, 3]);
  });
});

describe('layoutScanDraft on one clean photo', () => {
  it('reads the whole receipt with no warning', () => {
    const page = readReceiptLayout(receiptText(), GBP);
    const result = layoutScanDraft(page, GBP);
    expect(result.draft.items).toHaveLength(45);
    expect(result.draft.total_minor).toBe(45475);
    expect(result.warnings).toEqual([]);
  });
});

describe('layoutScanDraft rules', () => {
  const groups = [
    { code: 'A', rateBasisPoints: 2000, netMinor: 1000, taxMinor: 200, grossMinor: null },
    { code: 'Z', rateBasisPoints: 0, netMinor: 500, taxMinor: 0, grossMinor: null },
  ];

  it('infers a missing code from the table', () => {
    const r = layoutScanDraft(
      {
        lines: [line(1000, 'A'), line(500, null)],
        totals: totals({ totalMinor: 1700, taxMinor: 200, taxGroups: groups }),
      },
      GBP,
    );
    expect(r.draft.items[1]?.tax_code).toBe('Z');
    expect(r.warnings).toEqual([{ code: 'tax_code_inferred', index: 1 }]);
  });

  it('puts a coupon with another code on the receipt discount', () => {
    const r = layoutScanDraft(
      {
        lines: [line(1200, 'A'), line(-200, 'Z', { discountOf: 0 }), line(500, 'Z')],
        totals: totals({ totalMinor: 1500 }),
      },
      GBP,
    );
    expect(r.draft.items[0]?.coupon_minor).toBeUndefined();
    expect(r.draft.discount_minor).toBe(200);
    expect(r.warnings).toEqual([{ code: 'item_negative_as_discount' }]);
  });

  it('adds the tax to a total before tax, and says so', () => {
    const r = layoutScanDraft(
      {
        lines: [line(1000, 'A'), line(500, 'Z')],
        totals: totals({ totalExclMinor: 1500, taxMinor: 200 }),
      },
      GBP,
    );
    expect(r.draft.total_minor).toBe(1700);
    expect(r.draft.tax_included).toBe(false);
    expect(r.warnings).toEqual([{ code: 'total_excludes_tax' }]);
  });

  it('tells prices with the tax in them from the sums', () => {
    const r = layoutScanDraft(
      {
        lines: [line(1200, 'A'), line(500, 'Z')],
        totals: totals({ totalMinor: 1700, taxMinor: 200 }),
      },
      GBP,
    );
    expect(r.draft.tax_included).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it('omits the mode when the sums do not tell, and states the gaps', () => {
    const r = layoutScanDraft(
      {
        lines: [line(1000, null)],
        totals: totals({ totalMinor: 1300, taxMinor: 200, itemsSold: 2 }),
      },
      GBP,
    );
    expect(r.draft.tax_included).toBeUndefined();
    expect(r.warnings).toEqual([
      { code: 'tax_included_unknown' },
      { code: 'total_mismatch', difference_minor: 100 },
      { code: 'item_count_mismatch' },
    ]);
  });

  it('puts an unlinked coupon on the item right above it, and one with no item above on the discount', () => {
    const r = layoutScanDraft(
      {
        lines: [line(-100, 'Z'), line(1000, 'Z'), line(-300, 'Z'), line(-200, 'Z'), line(500, 'Z')],
        totals: totals({ totalMinor: 900 }),
      },
      GBP,
    );
    expect(r.draft.items.map((i) => [i.line_minor, i.coupon_minor])).toEqual([
      [1000, 500],
      [500, undefined],
    ]);
    expect(r.draft.discount_minor).toBe(100);
    expect(r.item_lines).toEqual([[1, 2, 3], [4]]);
    expect(r.warnings).toEqual([{ code: 'item_negative_as_discount' }]);
  });

  it('says when nothing was read', () => {
    const r = layoutScanDraft({ lines: [], totals: totals({}) }, GBP);
    expect(r.draft.items).toEqual([]);
    expect(r.warnings).toEqual([{ code: 'no_items' }, { code: 'total_missing' }]);
  });
});

describe('layoutScanDraft items to check', () => {
  const read = (lines: readonly LayoutLine[]) =>
    layoutScanDraft({ lines, totals: totals({}) }, GBP).check_items;

  it('checks an item whose two readings of the amount the printed numbers did not settle', () => {
    expect(read([line(399, null, { altLineMinor: 349 }), line(500, null)])).toEqual([0]);
  });

  it('checks an item with fewer than three letters of name', () => {
    expect(read([line(3301, null, { name: 'mc' }), line(500, null)])).toEqual([0]);
  });

  it('does not check an item read clearly with one amount', () => {
    expect(read([line(500, null, { confidence: 95 })])).toEqual([]);
  });
});
