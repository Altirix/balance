/**
 * Turns a server scan draft into the line and totals shapes of the on-device reader, so that the
 * scoring of receipt-truth.ts can compare both readers with the same ground truth. Pure.
 */
import {
  EMPTY_TOTALS,
  type LayoutLine,
  type LayoutTaxGroup,
  type LayoutTotals,
} from '@balance/receipt-reader';
import type { ScanDraft } from '@balance/schema';

/** An item number printed before or after the name: 4 to 8 digits on their own. */
const LEADING_NUMBER = /^(\d{4,8})\s+(.+)$/;
const TRAILING_NUMBER = /^(.+?)\s+(\d{4,8})$/;

/**
 * Splits an item number off a draft name. The draft has no item number field, so a model may put
 * the number in the name. The truth keeps the two apart.
 */
export function splitItemNumber(name: string): { name: string; itemNumber: string | null } {
  const text = name.trim();
  const lead = LEADING_NUMBER.exec(text);
  if (lead !== null) return { name: (lead[2] ?? '').trim(), itemNumber: lead[1] ?? null };
  const trail = TRAILING_NUMBER.exec(text);
  if (trail !== null) return { name: (trail[1] ?? '').trim(), itemNumber: trail[2] ?? null };
  return { name: text, itemNumber: null };
}

/** A percent such as `20` or `8.875` in basis points, or null. */
function basisPoints(rate: string | undefined): number | null {
  if (rate === undefined) return null;
  const n = Number(rate);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** The lines and totals of a draft. */
export interface DraftLayout {
  lines: LayoutLine[];
  totals: LayoutTotals;
  /** The draft's `tax_included`, or null when it was not told. */
  pricesIncludeTax: boolean | null;
}

/**
 * Draft to layout. Each item becomes a line. An item with `coupon_minor` is followed by a coupon
 * line with the negative amount, linked to the item by `discountOf`, as on the printed receipt.
 * The total before tax is the total minus the tax: the draft total always holds the tax.
 */
export function draftToLayout(draft: ScanDraft): DraftLayout {
  const lines: LayoutLine[] = [];
  let coupons = 0;
  for (const item of draft.items) {
    const { name, itemNumber } = splitItemNumber(item.name);
    const base = {
      name,
      itemNumber,
      altLineMinor: null,
      taxCode: item.tax_code ?? null,
      confidence: null,
      sourceLines: [],
      page: 0,
      doubtful: false,
    };
    const at = lines.length;
    lines.push({
      ...base,
      quantity: item.quantity,
      unitMinor: item.unit_minor,
      lineMinor: item.line_minor,
      discountOf: null,
    });
    if (item.coupon_minor !== undefined) {
      coupons += 1;
      lines.push({
        ...base,
        quantity: 1,
        unitMinor: item.coupon_minor,
        lineMinor: -item.coupon_minor,
        discountOf: at,
      });
    }
  }
  const taxGroups: LayoutTaxGroup[] = (draft.tax_groups ?? []).map((g) => ({
    code: g.code,
    rateBasisPoints: basisPoints(g.rate),
    netMinor: g.net_minor ?? null,
    taxMinor: g.tax_minor ?? null,
    grossMinor: null,
  }));
  const total = draft.total_minor;
  return {
    lines,
    totals: {
      ...EMPTY_TOTALS,
      totalMinor: total,
      totalExclMinor: total === null ? null : total - draft.tax_minor,
      taxMinor: draft.tax_minor,
      itemsSold: draft.item_count ?? null,
      savingsMinor: draft.savings_minor ?? null,
      couponCount: coupons,
      tipMinor: draft.tip_minor,
      serviceMinor: draft.service_minor ?? null,
      discountMinor: draft.discount_minor,
      taxGroups,
    },
    pricesIncludeTax: draft.tax_included ?? null,
  };
}
