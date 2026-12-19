import type { ScanDraft, ScanDraftItem } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ReceiptError } from '@balance/core';
import {
  choiceOf,
  compareScanDrafts,
  defaultChoices,
  mergeScanDrafts,
  takeAll,
} from '../src/index';
import { fcParams } from '../../core/test/support/fc-config';

const item = (
  name: string,
  line_minor: number,
  over: Partial<ScanDraftItem> = {},
): ScanDraftItem => ({
  name,
  quantity: 1,
  unit_minor: line_minor,
  line_minor,
  ...over,
});

function draft(items: ScanDraftItem[], over: Partial<ScanDraft> = {}): ScanDraft {
  const sum = items.reduce((n, i) => n + i.line_minor - (i.coupon_minor ?? 0), 0);
  return {
    currency: 'EUR',
    items,
    tax_minor: 0,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: sum,
    ...over,
  };
}

describe('compareScanDrafts', () => {
  it('pairs equal lines and reports each kind of difference', () => {
    const a = draft([
      item('Milk', 120, { tax_code: 'A' }),
      item('Bread', 250),
      item('Cheese', 480),
      item('Apples', 300, { coupon_minor: 50 }),
    ]);
    const b = draft([
      item('Milk', 120, { tax_code: 'A' }),
      item('Bread', 205),
      item('Cheese', 480, { tax_code: 'B', quantity: 2 }),
      item('Apples', 300),
      item('Water', 99),
    ]);
    const r = compareScanDrafts(a, b);
    expect(r.rows.map((x) => [x.kind, x.fields])).toEqual([
      ['equal', []],
      ['different', ['price']],
      ['different', ['quantity', 'tax_code']],
      ['different', ['coupon']],
      ['only_b', []],
    ]);
    expect(r.counts).toEqual({ equal: 1, different: 3, onlyA: 0, onlyB: 1 });
  });

  it('tolerates OCR noise in names when the price agrees', () => {
    const a = draft([item('CHICKEN BREAST 1KG', 899), item('Yoghurt', 150)]);
    const b = draft([item('CH1CKEN BREAST IKG', 899), item('Yoghurt', 150)]);
    const r = compareScanDrafts(a, b);
    expect(r.rows.map((x) => x.kind)).toEqual(['different', 'equal']);
    expect(r.rows[0]?.fields).toEqual(['name']);
  });

  it('pairs identical repeated lines in order and finds the one that is missing', () => {
    const a = draft([item('Beer', 350), item('Beer', 350), item('Crisps', 200), item('Beer', 350)]);
    const b = draft([item('Beer', 350), item('Crisps', 200), item('Beer', 350)]);
    const r = compareScanDrafts(a, b);
    expect(r.rows.filter((x) => x.kind === 'only_a')).toHaveLength(1);
    expect(r.rows.filter((x) => x.kind === 'equal')).toHaveLength(3);
    // Order is kept on both sides.
    const aSeq = r.rows.flatMap((x) => (x.aIndex === null ? [] : [x.aIndex]));
    const bSeq = r.rows.flatMap((x) => (x.bIndex === null ? [] : [x.bIndex]));
    expect(aSeq).toEqual([0, 1, 2, 3]);
    expect(bSeq).toEqual([0, 1, 2]);
  });

  it('does not match on the name alone', () => {
    const a = draft([item('Coffee', 300)]);
    const b = draft([item('Coffee', 300, { tax_code: 'A' }), item('Coffee', 450)]);
    const r = compareScanDrafts(a, b);
    expect(r.rows[0]?.b?.line_minor).toBe(300);
    expect(r.rows.map((x) => x.kind)).toEqual(['different', 'only_b']);
  });

  it('does not pair two unrelated lines only because they cost the same', () => {
    const a = draft([item('Toothpaste', 199)]);
    const b = draft([item('Bananas', 199)]);
    expect(compareScanDrafts(a, b).rows.map((x) => x.kind)).toEqual(['only_a', 'only_b']);
    // Out of place too: the cheap line of one side is not the cheap line of the other.
    const c = draft([item('Milk', 120), item('Toothpaste', 199)]);
    const d = draft([item('Bananas', 199), item('Milk', 120)]);
    expect(compareScanDrafts(c, d).rows.map((x) => [x.kind, x.aIndex, x.bIndex])).toEqual([
      ['only_b', null, 0],
      ['equal', 0, 1],
      ['only_a', 1, null],
    ]);
  });

  it('still pairs a garbled name between two good lines when the price agrees', () => {
    const a = draft([item('Milk', 120), item('Toothpaste', 199), item('Bread', 250)]);
    const b = draft([item('Milk', 120), item('#~:.xq7', 199), item('Bread', 250)]);
    const r = compareScanDrafts(a, b);
    expect(r.rows.map((x) => [x.kind, x.fields])).toEqual([
      ['equal', []],
      ['different', ['name']],
      ['equal', []],
    ]);
    // A neighbour on one side is enough: the last line of the receipt.
    const last = compareScanDrafts(
      draft([item('Milk', 120), item('Toothpaste', 199)]),
      draft([item('Milk', 120), item('Q8R', 199)]),
    );
    expect(last.rows.map((x) => x.kind)).toEqual(['equal', 'different']);
  });

  it('puts a line with a price and a name both changed on two rows, not a guess', () => {
    const a = draft([item('Pasta', 900)]);
    const b = draft([item('Wine', 1200)]);
    expect(compareScanDrafts(a, b).rows.map((x) => x.kind)).toEqual(['only_a', 'only_b']);
    // A name that is only half alike does not make up for a different price.
    const c = draft([item('Pastry', 1200)]);
    expect(compareScanDrafts(a, c).rows.map((x) => x.kind)).toEqual(['only_a', 'only_b']);
  });

  it('pairs a repeated line by its tax code and its coupon, not by position', () => {
    const byCode = compareScanDrafts(
      draft([item('Milk', 120, { tax_code: 'B' }), item('Milk', 120, { tax_code: 'A' })]),
      draft([item('Milk', 120, { tax_code: 'B' })]),
    );
    expect(byCode.rows.map((x) => [x.kind, x.aIndex, x.bIndex])).toEqual([
      ['equal', 0, 0],
      ['only_a', 1, null],
    ]);
    const byCoupon = compareScanDrafts(
      draft([item('Beer', 350, { coupon_minor: 50 }), item('Beer', 350)]),
      draft([item('Beer', 350, { coupon_minor: 50 })]),
    );
    expect(byCoupon.rows.map((x) => [x.kind, x.aIndex, x.bIndex])).toEqual([
      ['equal', 0, 0],
      ['only_a', 1, null],
    ]);
  });

  it('says which draft balances', () => {
    const good = draft([item('A', 1000), item('B', 500)]);
    const bad = draft([item('A', 1000), item('B', 50)], { total_minor: 1500 });
    expect(compareScanDrafts(good, bad).suggestion).toBe('a');
    expect(compareScanDrafts(bad, good).suggestion).toBe('b');
    expect(compareScanDrafts(good, good).suggestion).toBe('both');
    expect(compareScanDrafts(bad, bad).suggestion).toBe('neither');
    const checks = compareScanDrafts(good, bad).checks;
    expect(checks.b).toMatchObject({ total: 'mismatch', difference: 450, linesTotal: 1050 });
    expect(checks.a).toMatchObject({ total: 'match', balanced: true, lineCount: 2 });
  });

  it('checks tax groups and the item count', () => {
    const groups = [{ code: 'A', rate: '20', net_minor: 1000, tax_minor: 200 }];
    const a = draft([item('X', 1000, { tax_code: 'A' })], {
      tax_minor: 200,
      tax_groups: groups,
      item_count: 1,
      total_minor: 1200,
    });
    const b = { ...a, item_count: 2 };
    const r = compareScanDrafts(a, b);
    expect(r.checks.a.balanced).toBe(true);
    expect(r.checks.b.warnings.map((w) => w.code)).toEqual(['item_count_mismatch']);
    expect(r.suggestion).toBe('a');
    expect(r.totals.fields).toEqual(['item_count']);
  });

  it('reports totals that differ', () => {
    const a = draft([item('X', 100)], { tip_minor: 10, total_minor: 110 });
    const b = draft([item('X', 100)], { total_minor: 100, tax_included: true });
    expect(compareScanDrafts(a, b).totals).toEqual({
      differs: true,
      fields: ['tax_included', 'tip', 'total'],
    });
  });

  it('copes with empty drafts', () => {
    const r = compareScanDrafts(draft([]), draft([item('X', 1)]));
    expect(r.rows.map((x) => x.kind)).toEqual(['only_b']);
    expect(r.checks.a.total).toBe('unreadable');
  });
});

describe('mergeScanDrafts', () => {
  const a = draft([item('Milk', 120), item('Bread', 250), item('Gum', 90)]);
  const b = draft([item('Milk', 120), item('Bread', 205), item('Water', 99)], {
    tip_minor: 50,
    total_minor: 474,
  });
  const result = compareScanDrafts(a, b);

  it('takes everything from one side', () => {
    expect(mergeScanDrafts(a, b, takeAll('a'))).toEqual(a);
    expect(mergeScanDrafts(a, b, takeAll('b'))).toEqual(b);
  });

  it('builds one draft from per-row choices and a totals choice', () => {
    const rows = {
      [result.rows[1]?.id as string]: 'b' as const,
      [result.rows[2]?.id as string]: 'drop' as const,
      [result.rows[3]?.id as string]: 'b' as const,
    };
    const merged = mergeScanDrafts(a, b, { rows, totals: 'b', fallback: 'a' });
    expect(merged.items.map((i) => [i.name, i.line_minor])).toEqual([
      ['Milk', 120],
      ['Bread', 205],
      ['Water', 99],
    ]);
    expect(merged.tip_minor).toBe(50);
    expect(merged.total_minor).toBe(474);
  });

  it('leaves a line out when the side that lacks it is chosen', () => {
    const merged = mergeScanDrafts(a, b, { rows: {}, totals: 'a', fallback: 'b' });
    expect(merged.items.map((i) => i.name)).toEqual(['Milk', 'Bread', 'Water']);
  });

  it('is checked like any draft: no line left is refused', () => {
    expect(() => mergeScanDrafts(draft([item('X', 1)]), draft([]), takeAll('b'))).toThrow(
      ReceiptError,
    );
  });

  it('starts from the side that balances, else from the current draft', () => {
    const good = draft([item('A', 1000)]);
    const bad = draft([item('A', 100)], { total_minor: 1000 });
    expect(defaultChoices(compareScanDrafts(bad, good), 'a').fallback).toBe('b');
    expect(defaultChoices(compareScanDrafts(bad, bad), 'b').fallback).toBe('b');
    expect(choiceOf(takeAll('a'), 'x')).toBe('a');
  });
});

const itemArb = fc
  .record({
    name: fc.stringMatching(/^[a-z]{9,12}$/),
    price: fc.integer({ min: 1, max: 99_999 }),
    qty: fc.integer({ min: 1, max: 4 }),
    code: fc.constantFrom(undefined, 'A', 'B', 'Z'),
    coupon: fc.boolean(),
  })
  .map(({ name, price, qty, code, coupon }) =>
    item(name, price * 2, {
      quantity: qty,
      ...(code === undefined ? {} : { tax_code: code }),
      ...(coupon ? { coupon_minor: price } : {}),
    }),
  );
// Distinct names keep the edit tests unambiguous; repeated lines have their own tests.
const itemsArb = fc.uniqueArray(itemArb, { minLength: 1, maxLength: 40, selector: (i) => i.name });
const draftArb = itemsArb.map((items) => draft(items));

describe('properties', () => {
  it('a draft against itself is all equal, in order', () => {
    fc.assert(
      fc.property(fc.array(itemArb, { minLength: 1, maxLength: 40 }), (items) => {
        const d = draft(items);
        const r = compareScanDrafts(d, d);
        expect(r.rows).toHaveLength(items.length);
        expect(r.rows.every((x) => x.kind === 'equal')).toBe(true);
        expect(r.rows.map((x) => x.aIndex)).toEqual(items.map((_, i) => i));
        expect(r.totals.differs).toBe(false);
      }),
      fcParams(),
    );
  });

  it('merge with all A is A, with all B is B', () => {
    fc.assert(
      fc.property(draftArb, draftArb, (a, b) => {
        expect(mergeScanDrafts(a, b, takeAll('a'))).toEqual(a);
        expect(mergeScanDrafts(a, b, takeAll('b'))).toEqual(b);
      }),
      fcParams(),
    );
  });

  it('finds a dropped line, a changed price, and a changed code', () => {
    fc.assert(
      fc.property(
        draftArb.filter((d) => d.items.length >= 2),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        (a, x, y, z) => {
          const n = a.items.length;
          const drop = x % n;
          const price = (drop + 1 + (y % (n - 1))) % n;
          const code = (price + 1 + (z % Math.max(1, n - 1))) % n;
          fc.pre(new Set([drop, price, code]).size === 3 || n < 3);
          const items = a.items.map((it, i) => {
            if (i === price) return { ...it, line_minor: it.line_minor + 1 };
            if (i === code && i !== price) {
              return { ...it, tax_code: it.tax_code === 'Q' ? 'R' : 'Q' };
            }
            return it;
          });
          const edited = draft(items.filter((_, i) => i !== drop));
          const r = compareScanDrafts(a, edited);
          expect(r.rows.filter((row) => row.kind === 'only_a').map((row) => row.aIndex)).toEqual([
            drop,
          ]);
          expect(r.rows.some((row) => row.kind === 'only_b')).toBe(false);
          const changes = [
            { index: price, field: 'price' },
            { index: code, field: 'tax_code' },
          ].filter((c) => c.index !== drop && (c.field === 'price' || code !== price));
          for (const change of changes) {
            const row = r.rows.find((x2) => x2.aIndex === change.index);
            expect(row?.kind).toBe('different');
            expect(row?.fields).toContain(change.field);
          }
        },
      ),
      fcParams(),
    );
  });

  it('the rows keep the order of both drafts', () => {
    fc.assert(
      fc.property(draftArb, draftArb, (a, b) => {
        const r = compareScanDrafts(a, b);
        const aSeq = r.rows.flatMap((x) => (x.aIndex === null ? [] : [x.aIndex]));
        const bSeq = r.rows.flatMap((x) => (x.bIndex === null ? [] : [x.bIndex]));
        expect(aSeq).toEqual(a.items.map((_, i) => i));
        expect(bSeq).toEqual(b.items.map((_, i) => i));
      }),
      fcParams(),
    );
  });
});
