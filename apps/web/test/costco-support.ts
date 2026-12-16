import {
  buildReceiptExpense,
  receiptDraftFromScan,
  type ReceiptDraft,
  type ReceiptScanInput,
} from '@balance/core';
import { categoryById, newId, type ScanDraft, type ScanDraftItem } from '@balance/schema';
import truth from '../../../packages/core/test/receipt/fixtures/uk-warehouse.truth.json';
import { addExpense } from '../src/features/expenses/actions';
import { seedWithDan } from './expenses-support';

/**
 * The item data of the receipt fixture of core (`costco-uk.ts` reads this same file with node:fs,
 * which the jsdom project cannot do): name, line amount in pence, printed VAT code. A coupon is a
 * negative line. The code of the eggs line was cut off, so it is null.
 */
const COSTCO_UK_LINES: readonly (readonly [string, number, string | null])[] = truth.lines.map(
  (line, i) => {
    const unclear = truth.unclearCodes.find((u) => u.line === i);
    return [line.name, line.lineMinor, unclear === undefined ? line.taxCode : unclear.printed];
  },
);

/** The printed VAT summary of the receipt. */
const COSTCO_UK_SUMMARY = [
  { code: 'A', rate: '20.00', net_minor: 16374, tax_minor: 3274 },
  { code: 'Z', rate: '0.00', net_minor: 25827, tax_minor: 0 },
] as const;

/**
 * The Costco UK receipt of the core fixtures as a scan draft: 45 items with their VAT codes, 11
 * coupons on their items, VAT on top (A 20% 32.74, Z 0%), total 454.75. The eggs line has no
 * code in the fixture (cut off at the paper edge); `eggsCode` gives it the code that the
 * reader would tell from the table.
 */
export function costcoDraft(options: { eggsCode?: string | null } = {}): ScanDraft {
  const eggsCode = options.eggsCode === undefined ? 'Z' : options.eggsCode;
  const items: ScanDraftItem[] = [];
  let coupons = 0;
  for (const [name, amount, code] of COSTCO_UK_LINES) {
    if (amount < 0) {
      const last = items[items.length - 1];
      if (last === undefined) throw new Error('a coupon with no item');
      last.coupon_minor = (last.coupon_minor ?? 0) - amount;
      coupons -= amount;
      continue;
    }
    const taxCode = code ?? eggsCode;
    items.push({
      name,
      quantity: 1,
      unit_minor: amount,
      line_minor: amount,
      ...(taxCode === null ? {} : { tax_code: taxCode }),
    });
  }
  return {
    currency: 'GBP',
    items,
    tax_minor: 3274,
    tax_included: false,
    tip_minor: 0,
    discount_minor: 0,
    total_minor: 45475,
    tax_groups: COSTCO_UK_SUMMARY.map((g) => ({
      code: g.code,
      rate: g.rate.replace(/\.?0+$/, '') || '0',
      net_minor: g.net_minor,
      tax_minor: g.tax_minor,
    })),
    item_count: 45,
    savings_minor: coupons,
  };
}

/** The same receipt as core scan input. */
export function costcoScan(): ReceiptScanInput {
  return { ...costcoDraft() };
}

/** The receipt draft that core makes of it. */
export function costcoReceiptDraft(): ReceiptDraft {
  return receiptDraftFromScan(costcoScan(), { newItemId: newId });
}

/** Who takes a line: a member ID list for the line at `index`, with its name and tax code. */
export type Taker = (line: { index: number; name: string; code: string | null }) => string[];

/**
 * Saves the Costco receipt as an item split expense through the outbox. `taker` says who is on
 * each line; a line with no one stays open (I21).
 */
export async function seedCostco(taker: (g: Awaited<ReturnType<typeof seedWithDan>>) => Taker) {
  const g = await seedWithDan();
  const base = costcoReceiptDraft();
  const take = taker(g);
  const draft: ReceiptDraft = {
    ...base,
    lines: base.lines.map((l, index) => ({
      ...l,
      assignees: take({ index, name: l.name, code: l.tax_code ?? null }).map((id) => ({
        member_id: id as never,
        weight: 1,
      })),
    })),
  };
  const payload = buildReceiptExpense(draft, {
    title: 'Costco',
    expenseDate: '2025-11-01',
    categoryId: categoryById('food').entityId as never,
    payers: g.ana as never,
    baseCurrency: 'GBP',
    labels: {
      unnamedItem: 'Item',
      discount: 'Discount',
      tax: 'Tax',
      service: 'Service',
      tip: 'Tip',
    },
    newItemId: newId,
  });
  const event = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
  return { ...g, expenseId: event.entity_id, payload, draft };
}
