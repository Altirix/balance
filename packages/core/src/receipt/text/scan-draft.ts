import {
  MAX_RECEIPT_TAX_GROUPS,
  SCAN_MAX_ITEM_COUNT,
  SCAN_MAX_ITEMS,
  SCAN_MAX_QUANTITY,
  SCAN_MAX_WARNINGS,
  ScanDraft,
  type ScanDraftItem,
  type ScanDraftTaxGroup,
  type ScanWarning,
} from '@balance/schema';
import { MONEY_MAX_ABS } from '../../money/limits';
import {
  attachCoupon,
  inferTaxCodes,
  inferTaxMode,
  normalizeTaxCode,
  normalizeTaxRate,
  scanTaxWarnings,
} from '../tax';
import type { LayoutLine, LayoutTotals, ReceiptLayoutWarning } from './layout-types';
import type { ItemPosition } from './position';

/*
 * The scan draft of a coded layout reading (04 Algorithms sections 3.10 and 3.11): the lines and
 * totals of `readReceiptLayout` (one photo) or `mergeReceiptPages` (several) in the shape of the
 * server scan, so the review screen and `receiptDraftFromScan(draft, { negativeLines: 'coupons' })`
 * take it as is. The tax rules are the shared ones of receipt/tax.ts; this file only maps.
 */

/** What the mapping takes: a page of `readReceiptLayout` or the result of `mergeReceiptPages`. */
export interface LayoutReading {
  readonly lines: readonly LayoutLine[];
  readonly totals: LayoutTotals;
  /** The merge and check warnings, when the reading is a merge. */
  readonly warnings?: readonly ReceiptLayoutWarning[];
}

/** Options of `layoutScanDraft`. */
export interface LayoutScanDraftOptions {
  /** The receipt currency (the group currency or the one the member chose). */
  readonly currency: string;
}

/** Result of `layoutScanDraft`. */
export interface LayoutScanDraft {
  readonly draft: ScanDraft;
  /** The standard scan warnings (the same codes as the server scan). */
  readonly warnings: readonly ScanWarning[];
  /**
   * The warnings only a merge of photos can give (seams, second readings, payment, coupon count,
   * coupons with no item), with their plain English text. The standard checks are in `warnings`.
   */
  readonly mergeWarnings: readonly ReceiptLayoutWarning[];
  /** For each draft item, the indexes of the reading's lines it came from (item, then coupons). */
  readonly item_lines: readonly (readonly number[])[];
  /**
   * For each draft item, where it was read: the place of its item line, and the box of its first
   * coupon when that coupon was read on the same photo. Null when the line has no place.
   */
  readonly item_positions: readonly (ItemPosition | null)[];
}

/** The position of a draft item from the reading lines it came from (item line first). */
function itemPosition(
  lines: readonly LayoutLine[],
  indexes: readonly number[],
): ItemPosition | null {
  const [first, ...coupons] = indexes;
  const place = first === undefined ? null : (lines[first]?.place ?? null);
  if (place === null) return null;
  for (const c of coupons) {
    const cp = lines[c]?.place ?? null;
    if (cp !== null && cp.page === place.page) return { ...place, coupon: cp.box };
  }
  return { page: place.page, box: place.box };
}

/** Layout warning codes that the standard scan warnings do not cover. */
const MERGE_ONLY = new Set<ReceiptLayoutWarning['code']>([
  'pages_not_overlapping',
  'page_empty',
  'seam_ambiguous',
  'seam_line_kept',
  'seam_line_dropped',
  'seam_line_split',
  'line_amount_repaired',
  'totals_inconsistent',
  'payment_mismatch',
  'coupon_count_mismatch',
  'coupon_unlinked',
  'total_derived',
  'tax_table_code_repaired',
  'line_unnumbered_dropped',
  'page_redundant',
]);

const inMoney = (n: number | null): n is number =>
  n !== null && Number.isSafeInteger(n) && n >= 0 && n <= MONEY_MAX_ABS;

/** A rate in basis points as the percent text of the schema: 2000 gives `20`. */
function rateText(basisPoints: number | null): string | undefined {
  if (basisPoints === null || !Number.isSafeInteger(basisPoints) || basisPoints < 0)
    return undefined;
  return normalizeTaxRate((basisPoints / 100).toFixed(2)) ?? undefined;
}

/** The printed tax table as draft groups: each code once, rate or tax needed, at most 8. */
function draftGroups(totals: LayoutTotals): ScanDraftTaxGroup[] {
  const out: ScanDraftTaxGroup[] = [];
  for (const g of totals.taxGroups) {
    const code = normalizeTaxCode(g.code);
    if (code === null || out.some((o) => o.code === code)) continue;
    if (out.length >= MAX_RECEIPT_TAX_GROUPS) break;
    const rate = rateText(g.rateBasisPoints);
    const tax = inMoney(g.taxMinor) ? g.taxMinor : undefined;
    if (rate === undefined && tax === undefined) continue;
    out.push({
      code,
      ...(rate === undefined ? {} : { rate }),
      ...(inMoney(g.netMinor) ? { net_minor: g.netMinor } : {}),
      ...(tax === undefined ? {} : { tax_minor: tax }),
    });
  }
  return out;
}

function capped(warnings: ScanWarning[], draft: ScanDraft): ScanWarning[] {
  return [...warnings, ...scanTaxWarnings(draft)].slice(0, SCAN_MAX_WARNINGS);
}

/**
 * Maps a coded layout reading to a scan draft. Items carry the printed list price, their tax
 * code, and the coupons printed under them (`attachCoupon`; a coupon that does not fit goes to the
 * receipt discount). The tax table gives the groups; the sums tell whether prices include the
 * tax (`inferTaxMode`, absent when unknown) and the total to pay; lines with no code get the code
 * the table settles (`inferTaxCodes`, warning `tax_code_inferred`). The standard checks come from
 * `scanTaxWarnings`. Pure; never throws on any reading.
 */
export function layoutScanDraft(
  reading: LayoutReading,
  options: LayoutScanDraftOptions,
): LayoutScanDraft {
  const warnings: ScanWarning[] = [];
  const items: ScanDraftItem[] = [];
  const itemLines: number[][] = [];
  const inferredBefore = new Set<number>();
  /** Draft item index of each reading line that became an item. */
  const itemOf = new Map<number, number>();
  let discount = 0;
  let truncated = false;
  let lastWasItem = false;
  reading.lines.forEach((line, index) => {
    if (!Number.isSafeInteger(line.lineMinor) || Math.abs(line.lineMinor) > MONEY_MAX_ABS) {
      warnings.push({ code: 'item_price_invalid' });
      lastWasItem = false;
      return;
    }
    const code = normalizeTaxCode(line.taxCode);
    if (line.lineMinor < 0) {
      const amount = -line.lineMinor;
      // The item the coupon names, else the line just above when it is an item.
      const target =
        line.discountOf !== null
          ? itemOf.get(line.discountOf)
          : lastWasItem
            ? items.length - 1
            : undefined;
      const item = target === undefined ? undefined : items[target];
      const attached = item === undefined ? null : attachCoupon(item, amount, code);
      if (attached !== null && target !== undefined) {
        const { tax_code: taxCode, ...rest } = attached;
        items[target] =
          taxCode === undefined || taxCode === null ? rest : { ...rest, tax_code: taxCode };
        itemLines[target]?.push(index);
      } else {
        discount += amount;
        warnings.push({ code: 'item_negative_as_discount' });
      }
      return;
    }
    if (items.length >= SCAN_MAX_ITEMS) {
      truncated = true;
      lastWasItem = false;
      return;
    }
    const whole = Number.isInteger(line.quantity) && line.quantity >= 1;
    if (!whole) warnings.push({ code: 'quantity_not_whole', index: items.length });
    const quantity = Math.min(SCAN_MAX_QUANTITY, Math.max(1, Math.round(line.quantity) || 1));
    const unit = inMoney(line.unitMinor) ? line.unitMinor : null;
    if (line.taxCodeInferred === true) inferredBefore.add(items.length);
    itemOf.set(index, items.length);
    itemLines.push([index]);
    items.push({
      name: line.name,
      quantity,
      unit_minor: unit,
      line_minor: line.lineMinor,
      ...(code === null ? {} : { tax_code: code }),
    });
    if (line.name === '') warnings.push({ code: 'item_name_missing', index: items.length - 1 });
    lastWasItem = true;
  });
  if (truncated) warnings.push({ code: 'items_truncated' });

  const groups = draftGroups(reading.totals);
  const { totals } = reading;
  const lines = items.reduce((n, i) => n + i.line_minor - (i.coupon_minor ?? 0), 0);
  const groupTax = groups.reduce((n, g) => n + (g.tax_minor ?? 0), 0);
  const tax = inMoney(totals.taxMinor) ? totals.taxMinor : groupTax;
  // The amount to pay; when only the total before tax was read, that total plus the tax.
  const paid = [totals.totalMinor, totals.paymentMinor].find(inMoney);
  const excl = inMoney(totals.totalExclMinor) ? totals.totalExclMinor : null;
  const fromExcl = paid === undefined && excl !== null && tax > 0 && excl + tax <= MONEY_MAX_ABS;
  const printed = paid ?? (fromExcl ? excl + tax : (excl ?? undefined));
  const nets = groups.every((g) => g.net_minor !== undefined)
    ? groups.map((g) => g.net_minor as number)
    : null;
  const mode = inferTaxMode({
    lines,
    base: lines - discount,
    tax,
    total: printed ?? null,
    groupNets: nets,
    stated: null,
  });
  const included = mode.taxIncluded;
  if (mode.totalExcludesTax || fromExcl) warnings.push({ code: 'total_excludes_tax' });
  if (included === undefined && tax > 0) warnings.push({ code: 'tax_included_unknown' });

  // Codes the checks already took from the table, then the ones the table settles here.
  if (included !== undefined && groups.length > 0) {
    const { codes, inferred } = inferTaxCodes(items, groups, included);
    for (const i of inferred) {
      const item = items[i] as ScanDraftItem;
      const code = codes[i];
      if (code !== null && code !== undefined) items[i] = { ...item, tax_code: code };
      inferredBefore.add(i);
    }
  }
  for (const i of [...inferredBefore].sort((a, b) => a - b)) {
    warnings.push({ code: 'tax_code_inferred', index: i });
  }

  const total = mode.total !== null && inMoney(mode.total) ? mode.total : null;
  if (items.length === 0) warnings.push({ code: 'no_items' });
  if (total === null) warnings.push({ code: 'total_missing' });
  else {
    const sum = lines - discount + (included === true ? 0 : tax);
    if (sum !== total) {
      const difference = total - sum;
      warnings.push(
        Math.abs(difference) <= MONEY_MAX_ABS
          ? { code: 'total_mismatch', difference_minor: difference }
          : { code: 'total_mismatch' },
      );
    }
  }

  const count = totals.itemsSold;
  const savings = totals.savingsMinor;
  const parsed = ScanDraft.safeParse({
    currency: options.currency,
    items,
    tax_minor: tax,
    ...(included === undefined ? {} : { tax_included: included }),
    tip_minor: 0,
    discount_minor: Math.min(discount, MONEY_MAX_ABS),
    total_minor: total,
    ...(groups.length > 0 ? { tax_groups: groups } : {}),
    ...(count !== null && Number.isSafeInteger(count) && count >= 0 && count <= SCAN_MAX_ITEM_COUNT
      ? { item_count: count }
      : {}),
    ...(inMoney(savings) ? { savings_minor: savings } : {}),
  });
  const mergeWarnings = (reading.warnings ?? []).filter((w) => MERGE_ONLY.has(w.code));
  if (!parsed.success) {
    // Every value was checked above, so no reading should get here. Fail safe with no items.
    const empty: ScanDraft = {
      currency: options.currency,
      items: [],
      tax_minor: 0,
      tip_minor: 0,
      discount_minor: 0,
      total_minor: null,
    };
    return {
      draft: empty,
      warnings: [{ code: 'no_items' }, { code: 'total_missing' }],
      mergeWarnings,
      item_lines: [],
      item_positions: [],
    };
  }
  return {
    draft: parsed.data,
    warnings: capped(warnings, parsed.data),
    mergeWarnings,
    item_lines: itemLines,
    item_positions: itemLines.map((indexes) => itemPosition(reading.lines, indexes)),
  };
}
