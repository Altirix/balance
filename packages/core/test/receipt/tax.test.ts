import type { CategoryId, MemberId, ScanDraft } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  attachCoupon,
  buildReceiptExpense,
  checkReceiptTotal,
  inferTaxCodes,
  inferTaxMode,
  normalizeTaxCode,
  normalizeTaxRate,
  parseTaxRate,
  receiptAssignView,
  receiptDraftFromScan,
  receiptSplitInputs,
  scanTaxWarnings,
  taxFromRate,
  validateExpenseInvariants,
  type ReceiptDraft,
  type ReceiptScanInput,
} from '../../src/index';
import { KIND, uid } from '../projection/builders';
import { COSTCO_UK_LINES, COSTCO_UK_SUMMARY } from './costco-uk';

const ANA = uid(KIND.member, 1) as MemberId;
const BEN = uid(KIND.member, 2) as MemberId;
const CY = uid(KIND.member, 3) as MemberId;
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

const costcoScan: ReceiptScanInput = {
  currency: 'GBP',
  items: COSTCO_UK_LINES.map(([name, line_minor, tax_code]) => ({
    name,
    quantity: 1,
    line_minor,
    tax_code,
  })),
  tax_minor: 3274,
  discount_minor: 0,
  total_minor: 45475,
  tax_groups: COSTCO_UK_SUMMARY,
  item_count: 45,
  savings_minor: 5000,
};

const MEAT = new Set([
  'AA STEAK MINCE',
  'CHICKEN THIGHS',
  'CHICKEN FILLETS',
  'B/LESS WINGS',
  'AA BEEF PICANHA',
]);

/** Ana takes the A lines, Ben only meat (all Z), Cy the rest and Oral B (A); they share towels. */
function assignCostco(draft: ReceiptDraft): ReceiptDraft {
  const one = (member_id: MemberId) => [{ member_id, weight: 1 }];
  return {
    ...draft,
    lines: draft.lines.map((l) => {
      let assignees = one(CY);
      if (l.name === 'KS ROLL TOWEL 12PK') {
        assignees = [
          { member_id: ANA, weight: 1 },
          { member_id: CY, weight: 1 },
        ];
      } else if (l.name === 'ORAL B 3D 6 X 75ML') assignees = one(CY);
      else if (l.tax_code === 'A') assignees = one(ANA);
      else if (MEAT.has(l.name)) assignees = one(BEN);
      return { ...l, assignees };
    }),
  };
}

describe('Costco UK receipt: prices before VAT, codes A and Z, coupons (04 section 3.11)', () => {
  const draft = receiptDraftFromScan(costcoScan, { newItemId: ids(), negativeLines: 'coupons' });

  it('reads the draft: coupons on their items, the cut code told, VAT on top', () => {
    expect(draft.lines).toHaveLength(45);
    expect(draft.tax_included).toBe(false);
    expect(draft.tax).toBe(3274);
    expect(draft.tax_groups).toEqual([
      { code: 'A', rate: '20', amount: 3274 },
      { code: 'Z', rate: '0', amount: 0 },
    ]);
    const eggs = draft.lines.find((l) => l.name === 'MEDIUM EGGS 5 DZN');
    expect(eggs?.tax_code).toBe('Z');
    const dates = draft.lines.filter((l) => l.name === 'PITD MEDJOOL DATE');
    expect(dates.map((l) => [l.price, l.coupon])).toEqual([
      [449, 450],
      [449, 450],
    ]);
    const pillow = draft.lines.find((l) => l.name === 'FUR BODY PILLOW');
    expect([pillow?.price, pillow?.coupon, pillow?.tax_code]).toEqual([999, 900, 'A']);
    expect(checkReceiptTotal(draft)).toEqual({ kind: 'match', computed: 45475, stated: 45475 });
    expect(draft.printedItemCount).toBe(45);
    expect(draft.printedSavings).toBe(5000);
  });

  it('gives VAT only to the members who took A lines; shares sum to 454.75', () => {
    const assigned = assignCostco(draft);
    const expense = buildReceiptExpense(assigned, {
      title: 'Costco',
      expenseDate: '2026-11-28',
      categoryId: CATEGORY,
      payers: ANA,
      baseCurrency: 'GBP',
      labels,
      newItemId: ids(),
    });
    expect(expense.amount).toBe(45475);
    expect(expense.shares.map((s) => [s.member_id, s.amount])).toEqual([
      [ANA, 17377],
      [BEN, 11699],
      [CY, 16399],
    ]);
    expect(validateExpenseInvariants(expense, { baseCurrency: 'GBP' })).toEqual([]);

    const view = receiptAssignView(receiptSplitInputs(assigned), [ANA, BEN, CY]);
    expect(view.memberTaxes).toEqual([
      { member_id: ANA, net: 14481, tax: 2896, total: 17377 },
      { member_id: BEN, net: 11699, tax: 0, total: 11699 },
      { member_id: CY, net: 16021, tax: 378, total: 16399 },
    ]);
    expect(view.taxGroups).toEqual([
      { code: 'A', rate: '20', lines: 14, net: 16374, tax: 3274, total: 19648 },
      { code: 'Z', rate: '0', lines: 31, net: 25827, tax: 0, total: 25827 },
    ]);
    const line = (name: string) => view.lines.find((l) => draft.lines[l.index]?.name === name);
    expect(line('KS ROLL TOWEL 12PK')).toMatchObject({ net: 1789, tax: 357, gross: 2146 });
    expect(line('ORAL B 3D 6 X 75ML')).toMatchObject({ net: 999, tax: 200, gross: 1199 });
    expect(line('SKIN1004 CENTELLA')).toMatchObject({
      price: 1499,
      coupon: 500,
      tax: 300,
      tax_code: 'A',
      tax_exact: true,
    });
    expect(line('AA STEAK MINCE')).toMatchObject({ tax: 0, tax_code: 'Z' });
    expect(view.lines.reduce((n, l) => n + l.tax, 0)).toBe(3274);
  });

  it('keeps coupons as coded discount lines when asked, and the shares still sum', () => {
    const lines = receiptDraftFromScan(costcoScan, { newItemId: ids(), negativeLines: 'lines' });
    expect(lines.lines).toHaveLength(56);
    const assigned: ReceiptDraft = {
      ...lines,
      lines: lines.lines.map((l) => ({ ...l, assignees: [{ member_id: ANA, weight: 1 }] })),
    };
    const view = receiptAssignView(receiptSplitInputs(assigned), [ANA]);
    expect(view.counts).toBe(true);
    expect(view.memberTaxes).toEqual([{ member_id: ANA, net: 42201, tax: 3274, total: 45475 }]);
    // A coupon line with code A carries negative VAT: it lowers the base of its group.
    const coupon = view.lines.find((l) => l.price === -900);
    expect(coupon?.tax).toBeLessThan(0);
  });

  it('checks the scan draft against the VAT summary', () => {
    const A_ROW = { code: 'A', rate: '20', net_minor: 16374, tax_minor: 3274 };
    const Z_ROW = { code: 'Z', rate: '0', net_minor: 25827, tax_minor: 0 };
    const scanDraft: ScanDraft = {
      currency: 'GBP',
      items: draft.lines.map((l) => ({
        name: l.name,
        quantity: 1,
        unit_minor: null,
        line_minor: l.price + (l.coupon ?? 0),
        ...(l.coupon === undefined ? {} : { coupon_minor: l.coupon }),
        ...(l.name === 'MEDIUM EGGS 5 DZN' || l.tax_code == null ? {} : { tax_code: l.tax_code }),
      })),
      tax_minor: 3274,
      tax_included: false,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: 45475,
      tax_groups: [A_ROW, Z_ROW],
      item_count: 45,
      savings_minor: 5000,
    };
    // The eggs line has no code, so the Z lines fall 9.99 short of the printed net.
    expect(scanTaxWarnings(scanDraft)).toEqual([{ code: 'tax_group_net_mismatch', tax_code: 'Z' }]);
    const eggs = scanDraft.items.findIndex((i) => i.name === 'MEDIUM EGGS 5 DZN');
    const fixed = {
      ...scanDraft,
      items: scanDraft.items.map((i, k) => (k === eggs ? { ...i, tax_code: 'Z' } : i)),
    };
    expect(scanTaxWarnings(fixed)).toEqual([]);
    expect(scanTaxWarnings({ ...fixed, item_count: 44, savings_minor: 4000 })).toEqual([
      { code: 'item_count_mismatch' },
      { code: 'savings_mismatch', difference_minor: -1000 },
    ]);
    const onlyA = scanTaxWarnings({
      ...fixed,
      tax_minor: 3300,
      tax_groups: [A_ROW],
    });
    const zLines = fixed.items.filter((i) => i.tax_code === 'Z').length;
    expect(onlyA.filter((w) => w.code === 'tax_code_unknown')).toHaveLength(zLines);
    expect(onlyA.at(-1)).toEqual({ code: 'tax_groups_mismatch', difference_minor: 26 });
    expect(
      scanTaxWarnings({
        ...fixed,
        tax_groups: [{ code: 'A', rate: '20', net_minor: 16374, tax_minor: 3000 }, Z_ROW],
        tax_minor: 3000,
      }).map((w) => w.code),
    ).toEqual(['tax_rate_mismatch']);
  });
});

describe('US receipt: sales tax on taxable lines only', () => {
  const scan: ReceiptScanInput = {
    currency: 'USD',
    items: [
      { name: 'Paper towels', line_minor: 1299, tax_code: 'T' },
      { name: 'Milk', line_minor: 349 },
      { name: 'Bread', line_minor: 299 },
      { name: 'Apples', line_minor: 450, tax_code: null },
      { name: 'Detergent', line_minor: 899, tax_code: 't' },
    ],
    tax_minor: 195,
    total_minor: 3491,
    tax_groups: [{ code: 'T', rate: '8.875' }],
  };

  it('adds the tax of the taxable lines to their members only', () => {
    const draft = receiptDraftFromScan(scan, { newItemId: ids() });
    expect(draft.tax_included).toBe(false);
    expect(draft.tax_groups).toEqual([{ code: 'T', rate: '8.875', amount: 195 }]);
    const plan: Record<string, MemberId> = {
      'Paper towels': ANA,
      Milk: ANA,
      Bread: BEN,
      Apples: BEN,
      Detergent: CY,
    };
    const assigned = {
      ...draft,
      lines: draft.lines.map((l) => ({
        ...l,
        assignees: [{ member_id: plan[l.name] as MemberId, weight: 1 }],
      })),
    };
    const view = receiptAssignView(receiptSplitInputs(assigned), [ANA, BEN, CY]);
    expect(view.members.map((m) => [m.member_id, m.items, m.tax, m.total])).toEqual([
      [ANA, 1648, 115, 1763],
      [BEN, 749, 0, 749],
      [CY, 899, 80, 979],
    ]);
    expect(view.lines.map((l) => l.tax)).toEqual([115, 0, 0, 0, 80]);
    expect(view.untypedTax).toBe(0);
    const expense = buildReceiptExpense(assigned, {
      title: 'Store',
      expenseDate: '2026-11-28',
      categoryId: CATEGORY,
      payers: BEN,
      baseCurrency: 'USD',
      labels,
      newItemId: ids(),
    });
    expect(expense.shares.reduce((n, s) => n + s.amount, 0)).toBe(3491);
  });

  it('shows the tax inside the prices when they include it, and adds nothing', () => {
    const draft = receiptDraftFromScan(
      {
        currency: 'EUR',
        items: [
          { name: 'Book', line_minor: 1070, tax_code: 'B' },
          { name: 'Wine', line_minor: 1200, tax_code: 'A' },
        ],
        tax_minor: 270,
        total_minor: 2270,
        tax_groups: [
          { code: 'A', rate: '20', tax_minor: 200 },
          { code: 'B', rate: '7', tax_minor: 70 },
        ],
      },
      { newItemId: ids() },
    );
    expect(draft.tax_included).toBe(true);
    const assigned = {
      ...draft,
      lines: draft.lines.map((l, i) => ({
        ...l,
        assignees: [{ member_id: i === 0 ? ANA : BEN, weight: 1 }],
      })),
    };
    const view = receiptAssignView(receiptSplitInputs(assigned), [ANA, BEN]);
    expect(view.members.map((m) => [m.total, m.tax])).toEqual([
      [1070, 0],
      [1200, 0],
    ]);
    expect(view.memberTaxes.map((m) => [m.net, m.tax, m.total])).toEqual([
      [1000, 70, 1070],
      [1000, 200, 1200],
    ]);
    expect(view.lines.map((l) => [l.net, l.tax, l.gross])).toEqual([
      [1000, 70, 1070],
      [1000, 200, 1200],
    ]);
  });
});

describe('tax helpers', () => {
  it('reads and cleans rates and codes', () => {
    expect(parseTaxRate('20')).toBe(200_000n);
    expect(parseTaxRate('8.875')).toBe(88_750n);
    expect(parseTaxRate('100.5')).toBeNull();
    expect(parseTaxRate('1e2')).toBeNull();
    expect(normalizeTaxRate('20.00%')).toBe('20');
    expect(normalizeTaxRate('5,5')).toBe('5.5');
    expect(normalizeTaxRate(8.875)).toBe('8.875');
    expect(normalizeTaxRate('0.00')).toBe('0');
    expect(normalizeTaxRate('120')).toBeNull();
    expect(normalizeTaxRate('abc')).toBeNull();
    expect(normalizeTaxCode(' a ')).toBe('A');
    expect(normalizeTaxCode('A*')).toBe('A');
    expect(normalizeTaxCode('TAXED')).toBeNull();
    expect(normalizeTaxCode('-')).toBeNull();
  });

  it('computes tax from a rate with integer maths, half away from zero', () => {
    expect(taxFromRate(16374, '20', false)).toBe(3275);
    expect(taxFromRate(2198, '8.875', false)).toBe(195);
    expect(taxFromRate(1200, '20', true)).toBe(200);
    expect(taxFromRate(-250, '20', false)).toBe(-50);
    expect(taxFromRate(5, '10', false)).toBe(1);
  });

  it('tells the tax mode from the sums, and fixes a total read before tax', () => {
    const costco = {
      lines: 42201,
      base: 42201,
      tax: 3274,
      groupNets: [16374, 25827],
      stated: null,
    };
    expect(inferTaxMode({ ...costco, total: 45475 })).toEqual({
      taxIncluded: false,
      total: 45475,
      totalExcludesTax: false,
    });
    expect(inferTaxMode({ ...costco, total: 42201 })).toEqual({
      taxIncluded: false,
      total: 45475,
      totalExcludesTax: true,
    });
    const shop = { lines: 1000, base: 1000, tax: 190, groupNets: null };
    expect(inferTaxMode({ ...shop, total: 1000, stated: false }).taxIncluded).toBe(true);
    expect(inferTaxMode({ ...shop, total: 1190, stated: true }).taxIncluded).toBe(false);
    expect(inferTaxMode({ ...shop, total: 1500, stated: null }).taxIncluded).toBeUndefined();
    expect(inferTaxMode({ ...shop, total: null, stated: true }).taxIncluded).toBe(true);
  });

  it('puts a coupon on its item only when it fits', () => {
    const item = { line_minor: 899, tax_code: 'Z' };
    expect(attachCoupon(item, 450, 'Z')).toEqual({
      line_minor: 899,
      tax_code: 'Z',
      coupon_minor: 450,
    });
    expect(attachCoupon(item, 450, 'A')).toBeNull();
    expect(attachCoupon(item, 900, 'Z')).toBeNull();
    expect(attachCoupon({ line_minor: 999, tax_code: null }, 200, 'Z')).toEqual({
      line_minor: 999,
      tax_code: 'Z',
      coupon_minor: 200,
    });
  });

  it('keeps a tax_included flag that is set; the sums decide only when it is missing', () => {
    const scan = {
      currency: 'GBP',
      items: [{ name: 'Tea', line_minor: 700 }],
      tax_minor: 140,
      total_minor: 840,
    };
    const draftOf = (tax_included?: boolean | null) =>
      receiptDraftFromScan({ ...scan, tax_included }, { newItemId: ids() });
    expect(draftOf(undefined).tax_included).toBe(false);
    expect(draftOf(null).tax_included).toBe(false);
    expect(draftOf(true).tax_included).toBe(true);
    expect(draftOf(true).statedTotal).toBe(840);
    expect(draftOf(false).tax_included).toBe(false);
  });

  it('tells a missing code from the summary', () => {
    const groups = [
      { code: 'A', net_minor: 300 },
      { code: 'Z', net_minor: 500 },
    ];
    const lines = [
      { line_minor: 300, tax_code: 'A' },
      { line_minor: 200, tax_code: 'Z' },
      { line_minor: 300, tax_code: null },
    ];
    expect(inferTaxCodes(lines, groups, false)).toEqual({ codes: ['A', 'Z', 'Z'], inferred: [2] });
    expect(inferTaxCodes(lines, [{ code: 'A' }, { code: 'Z' }], false).inferred).toEqual([]);
    // Two groups are short (A by 3.00, Z by 5.00): open lines of 1.00 and 2.00 fill A as a set,
    // but neither line fits a gap alone, so no code is guessed.
    expect(
      inferTaxCodes(
        [
          { line_minor: 100, tax_code: null },
          { line_minor: 200, tax_code: null },
        ],
        [
          { code: 'A', net_minor: 300 },
          { code: 'Z', net_minor: 500 },
        ],
        false,
      ),
    ).toEqual({ codes: [null, null], inferred: [] });
  });

  it('allows half a minor unit of rounding per line before it says the rate does not fit', () => {
    const rateWarnings = (taxMinor: number) =>
      scanTaxWarnings({
        currency: 'GBP',
        items: [1001, 1001, 1001, 1001].map((line_minor) => ({
          name: 'Tea',
          quantity: 1,
          unit_minor: line_minor,
          line_minor,
          tax_code: 'A',
        })),
        tax_minor: taxMinor,
        tip_minor: 0,
        discount_minor: 0,
        total_minor: 4004 + taxMinor,
        tax_groups: [{ code: 'A', rate: '20', tax_minor: taxMinor }],
      }).filter((w) => w.code === 'tax_rate_mismatch');
    // 20% of 40.04 is 8.01. Four lines may round 2 units apart from it, not 3.
    expect(rateWarnings(803)).toEqual([]);
    expect(rateWarnings(799)).toEqual([]);
    expect(rateWarnings(804)).toEqual([{ code: 'tax_rate_mismatch', tax_code: 'A' }]);
  });
});
