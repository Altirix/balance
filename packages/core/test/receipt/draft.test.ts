import type { CategoryId, ItemId, MemberId } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  ReceiptError,
  buildReceiptExpense,
  checkReceiptTotal,
  isOpenReceipt,
  receiptComputedTotal,
  receiptDraftFromScan,
  receiptSplitInputs,
  resolveReceiptTotal,
  validateExpenseInvariants,
  type ReceiptDraft,
  type ReceiptScanInput,
} from '../../src/index';
import { KIND, uid } from '../projection/builders';
import { codeOfFor } from '../support/errors';

const A = uid(KIND.member, 1) as MemberId;
const B = uid(KIND.member, 2) as MemberId;
const C = uid(KIND.member, 3) as MemberId;
const CATEGORY = uid(KIND.entity, 9999) as CategoryId;
const labels = {
  unnamedItem: 'Item',
  discount: 'Discount',
  tax: 'Tax',
  service: 'Service',
  tip: 'Tip',
};

function ids() {
  let n = 0;
  return () => uid(KIND.item, ++n);
}

const codeOf = codeOfFor(ReceiptError);

const scan: ReceiptScanInput = {
  currency: 'EUR',
  items: [
    { name: '  Pizza   Margherita ', quantity: 1, line_minor: 1800 },
    { name: 'Pasta', quantity: null, line_minor: 1450 },
    { name: 'Beer', quantity: 3, line_minor: 1500 },
    { name: 'Wine', line_minor: 2400 },
    { name: 'Coupon', quantity: 1, line_minor: -300 },
  ],
  tax_minor: 490,
  service_minor: 685,
  tip_minor: 500,
  discount_minor: 0,
  total_minor: 8525,
};

function assign(draft: ReceiptDraft, plan: Record<string, [MemberId, number][]>): ReceiptDraft {
  return {
    ...draft,
    lines: draft.lines.map((l) => ({
      ...l,
      assignees: (plan[l.name] ?? []).map(([member_id, weight]) => ({ member_id, weight })),
    })),
  };
}

const plan: Record<string, [MemberId, number][]> = {
  'Pizza Margherita': [
    [A, 1],
    [B, 1],
    [C, 1],
  ],
  Pasta: [[A, 1]],
  Beer: [
    [A, 2],
    [C, 1],
  ],
  Wine: [
    [B, 1],
    [C, 1],
  ],
  Coupon: [[A, 1]],
};

describe('receiptDraftFromScan', () => {
  it('keeps negative lines as assignable discount lines when asked', () => {
    const draft = receiptDraftFromScan(scan, { newItemId: ids(), negativeLines: 'lines' });
    expect(draft.lines.map((l) => [l.name, l.quantity, l.price])).toEqual([
      ['Pizza Margherita', 1, 1800],
      ['Pasta', null, 1450],
      ['Beer', 3, 1500],
      ['Wine', null, 2400],
      ['Coupon', 1, -300],
    ]);
    expect(new Set(draft.lines.map((l) => l.item_id)).size).toBe(5);
    expect(draft.lines.every((l) => l.assignees.length === 0)).toBe(true);
    expect(checkReceiptTotal(draft)).toEqual({ kind: 'match', computed: 8525, stated: 8525 });
  });

  it('by default adds negative lines to the receipt discount', () => {
    const draft = receiptDraftFromScan(scan, { newItemId: ids() });
    expect(draft.lines).toHaveLength(4);
    expect(draft.discount).toBe(300);
    expect(receiptComputedTotal(draft)).toBe(8525);
  });

  it('works with zero-decimal and three-decimal currencies', () => {
    const jpy = receiptDraftFromScan(
      { currency: 'JPY', items: [{ name: 'Ramen', line_minor: 1000 }], total_minor: 1000 },
      { newItemId: ids() },
    );
    expect(checkReceiptTotal(jpy).kind).toBe('match');
    const kwd = receiptDraftFromScan(
      { currency: 'KWD', items: [{ name: 'Tea', line_minor: 1250 }], tax_minor: 5 },
      { newItemId: ids() },
    );
    expect(checkReceiptTotal(kwd)).toEqual({ kind: 'no_stated_total', computed: 1255 });
  });

  it('refuses bad input with typed codes', () => {
    const newItemId = ids();
    expect(codeOf(() => receiptDraftFromScan({ ...scan, currency: 'XXX' }, { newItemId }))).toBe(
      'RECEIPT_CURRENCY_UNKNOWN',
    );
    expect(codeOf(() => receiptDraftFromScan({ ...scan, items: [] }, { newItemId }))).toBe(
      'RECEIPT_NO_ITEMS',
    );
    expect(codeOf(() => receiptDraftFromScan({ ...scan, tip_minor: -1 }, { newItemId }))).toBe(
      'RECEIPT_AMOUNT_INVALID',
    );
    expect(
      codeOf(() =>
        receiptDraftFromScan({ ...scan, items: [{ name: 'x', line_minor: 1.5 }] }, { newItemId }),
      ),
    ).toBe('RECEIPT_AMOUNT_INVALID');
    const many = Array.from({ length: 201 }, () => ({ name: 'x', line_minor: 1 }));
    expect(codeOf(() => receiptDraftFromScan({ ...scan, items: many }, { newItemId }))).toBe(
      'RECEIPT_TOO_MANY_ITEMS',
    );
  });
});

describe('total mismatch', () => {
  const short = receiptDraftFromScan({ ...scan, total_minor: 8600 }, { newItemId: ids() });

  it('gives the typed difference', () => {
    expect(checkReceiptTotal(short)).toEqual({
      kind: 'mismatch',
      computed: 8525,
      stated: 8600,
      difference: 75,
    });
  });

  it('blocks building the expense', () => {
    expect(
      codeOf(() =>
        buildReceiptExpense(short, {
          title: 'Dinner',
          expenseDate: '2026-01-10',
          categoryId: CATEGORY,
          payers: A,
          baseCurrency: 'EUR',
          labels,
          newItemId: ids(),
        }),
      ),
    ).toBe('RECEIPT_TOTAL_MISMATCH');
  });

  it('resolves with an adjustment line (positive or negative) or with the computed total', () => {
    const fixed = resolveReceiptTotal(short, 'adjustment_line', {
      newItemId: ids(),
      name: 'Adjustment',
    });
    const last = fixed.lines[fixed.lines.length - 1];
    expect(last).toMatchObject({ name: 'Adjustment', price: 75, assignees: [] });
    expect(checkReceiptTotal(fixed).kind).toBe('match');
    const over = receiptDraftFromScan({ ...scan, total_minor: 8500 }, { newItemId: ids() });
    const minus = resolveReceiptTotal(over, 'adjustment_line', { newItemId: ids(), name: 'Adj' });
    expect(minus.lines[minus.lines.length - 1]?.price).toBe(-25);
    expect(checkReceiptTotal(minus).kind).toBe('match');
    const trusted = resolveReceiptTotal(short, 'use_computed_total', {
      newItemId: ids(),
      name: 'x',
    });
    expect(checkReceiptTotal(trusted)).toEqual({ kind: 'match', computed: 8525, stated: 8525 });
  });
});

describe('buildReceiptExpense', () => {
  const draft = receiptDraftFromScan(scan, { newItemId: ids(), negativeLines: 'lines' });
  const options = {
    title: 'Dinner',
    expenseDate: '2026-01-10',
    categoryId: CATEGORY,
    payers: A,
    baseCurrency: 'EUR',
    labels,
    newItemId: ids(),
  };

  it('gives the worked example of 04 section 3.4 when every line is assigned', () => {
    const data = buildReceiptExpense(assign(draft, plan), options);
    expect(data.amount).toBe(8525);
    expect(data.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [A, 3423],
      [B, 2240],
      [C, 2862],
    ]);
    expect(isOpenReceipt(data.split)).toBe(false);
    expect(data.items.map((r) => [r.kind, r.label, r.amount])).toEqual([
      ['item', 'Pizza Margherita', 1800],
      ['item', 'Pasta', 1450],
      ['item', 'Beer', 1500],
      ['item', 'Wine', 2400],
      ['item', 'Coupon', -300],
      ['tax', 'Tax', 490],
      ['service', 'Service', 685],
      ['tip', 'Tip', 500],
    ]);
    expect(validateExpenseInvariants(data, { baseCurrency: 'EUR' })).toEqual([]);
  });

  it('keeps the service split of the draft (04 section 3.16, I26)', () => {
    const equal = buildReceiptExpense(
      { ...assign(draft, plan), service_split: { mode: 'equal' } },
      options,
    );
    // The service 685 in equal parts: 229 to A (lowest ID), 228 to B and C.
    expect(equal.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [A, 3377],
      [B, 2288],
      [C, 2860],
    ]);
    expect(equal.split.method === 'item' && equal.split.inputs.service_split).toEqual({
      mode: 'equal',
    });
    const one = buildReceiptExpense(
      { ...assign(draft, plan), service_split: { mode: 'member', member_id: C } },
      options,
    );
    expect(one.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [A, 3148],
      [B, 2060],
      [C, 3317],
    ]);
    const plain = { ...assign(draft, plan), service_split: { mode: 'proportional' as const } };
    expect(receiptSplitInputs(plain)).toEqual(receiptSplitInputs(assign(draft, plan)));
    expect(validateExpenseInvariants(one, { baseCurrency: 'EUR' })).toEqual([]);
  });

  it('gives an open receipt that does not count while a line has no member (I21)', () => {
    const partial = assign(draft, { ...plan, Wine: [] });
    const data = buildReceiptExpense(partial, options);
    expect(isOpenReceipt(data.split)).toBe(true);
    expect(data.shares).toEqual(data.payers);
    expect(validateExpenseInvariants(data, { baseCurrency: 'EUR' })).toEqual([]);
  });

  it('a member with only the coupon line keeps the receipt open (ITEM_SUBTOTAL_NEGATIVE)', () => {
    const onlyCoupon = assign(draft, {
      'Pizza Margherita': [[A, 1]],
      Pasta: [[A, 1]],
      Beer: [[A, 1]],
      Wine: [[C, 1]],
      Coupon: [[B, 1]],
    });
    const open = buildReceiptExpense(onlyCoupon, options);
    expect(isOpenReceipt(open.split)).toBe(true);
    expect(open.shares).toEqual(open.payers);
  });

  it('converts a foreign receipt once for the total and allocates the base lines', () => {
    const usd = { ...assign(draft, plan), currency: 'USD' };
    const data = buildReceiptExpense(usd, {
      ...options,
      rate: { rate: '0.9137', source: 'provider', rateDate: '2026-01-09' },
    });
    expect(data.base_amount).toBe(7789); // 8525 x 0.9137 = 7789.29
    expect(data.shares.reduce((a, s) => a + s.base_amount, 0)).toBe(7789);
    expect(data.rate_date).toBe('2026-01-09');
    expect(validateExpenseInvariants(data, { baseCurrency: 'EUR' })).toEqual([]);
    expect(codeOf(() => buildReceiptExpense(usd, options))).toBe('RECEIPT_RATE_MISSING');
  });

  it('takes payer lines that sum to the total, and refuses others', () => {
    const data = buildReceiptExpense(assign(draft, plan), {
      ...options,
      payers: [
        { member_id: A, amount: 5000 },
        { member_id: B, amount: 3525 },
      ],
    });
    expect(data.payers.map((p) => p.amount)).toEqual([5000, 3525]);
    expect(
      codeOf(() =>
        buildReceiptExpense(assign(draft, plan), {
          ...options,
          payers: [{ member_id: A, amount: 1 }],
        }),
      ),
    ).toBe('RECEIPT_PAYERS_INVALID');
  });

  it('writes service only when above 0, so old readers see the old shape', () => {
    const plain = receiptDraftFromScan(
      { currency: 'EUR', items: [{ name: 'Soup', line_minor: 500 }] },
      { newItemId: ids() },
    );
    expect('service' in receiptSplitInputs(plain)).toBe(false);
    expect(receiptSplitInputs(draft).service).toBe(685);
  });

  it('names an empty line with the unnamed label', () => {
    const blank = receiptDraftFromScan(
      { currency: 'EUR', items: [{ name: '   ', line_minor: 500 }] },
      { newItemId: ids() },
    );
    const data = buildReceiptExpense(
      {
        ...blank,
        lines: blank.lines.map((l) => ({ ...l, assignees: [{ member_id: A, weight: 1 }] })),
      },
      options,
    );
    expect(data.items[0]?.label).toBe('Item');
    expect(data.items[0]?.id).toBe(blank.lines[0]?.item_id as ItemId);
  });
});
