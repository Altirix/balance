import {
  at,
  attachCoupon,
  inferTaxCodes,
  inferTaxMode,
  MONEY_MAX_ABS,
  normalizeTaxCode,
  normalizeTaxRate,
  scanTaxWarnings,
} from '@balance/core';
import {
  MAX_RECEIPT_TAX_GROUPS,
  SCAN_MAX_ITEM_COUNT,
  SCAN_MAX_ITEMS,
  SCAN_MAX_QUANTITY,
  SCAN_MAX_WARNINGS,
  SCAN_TEXT_LOW_CONFIDENCE,
  ScanDraft,
  type ScanDraftItem,
  type ScanDraftTaxGroup,
  type ScanWarning,
} from '@balance/schema';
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
  /**
   * Draft items to check against the receipt: read with low confidence, with OCR letters fixed in
   * the amount, or with no name.
   */
  readonly check_items: readonly number[];
  /** Mean OCR confidence of the lines read (0 to 100), or null when the reader gave none. */
  readonly mean_confidence: number | null;
  /** The printed subtotal minus the lines, when the lines do not add up to it; else null. */
  readonly subtotal_gap: number | null;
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
  'line_not_item',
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

type ReadingLine = LayoutReading['lines'][number];

/** Builds the draft items from the reading lines, with coupons attached to their items. */
class DraftItems {
  readonly warnings: ScanWarning[] = [];
  readonly items: ScanDraftItem[] = [];
  readonly itemLines: number[][] = [];
  readonly inferredBefore = new Set<number>();
  discount = 0;
  /** Draft item index of each reading line that became an item. */
  private readonly itemOf = new Map<number, number>();
  private truncated = false;
  private lastWasItem = false;

  constructor(lines: readonly ReadingLine[]) {
    lines.forEach((line, index) => this.add(line, index));
    if (this.truncated) this.warnings.push({ code: 'items_truncated' });
  }

  private add(line: ReadingLine, index: number): void {
    if (!Number.isSafeInteger(line.lineMinor) || Math.abs(line.lineMinor) > MONEY_MAX_ABS) {
      this.warnings.push({ code: 'item_price_invalid' });
      this.lastWasItem = false;
      return;
    }
    const code = normalizeTaxCode(line.taxCode);
    if (line.lineMinor < 0) this.coupon(line, index, code);
    else if (this.items.length >= SCAN_MAX_ITEMS) {
      this.truncated = true;
      this.lastWasItem = false;
    } else this.item(line, index, code);
  }

  /** The item the coupon names, else the line just above when it is an item. */
  private couponTarget(line: ReadingLine): number | undefined {
    if (line.discountOf !== null) return this.itemOf.get(line.discountOf);
    return this.lastWasItem ? this.items.length - 1 : undefined;
  }

  private coupon(line: ReadingLine, index: number, code: string | null): void {
    const amount = -line.lineMinor;
    const target = this.couponTarget(line);
    const item = target === undefined ? undefined : this.items[target];
    const attached = item === undefined ? null : attachCoupon(item, amount, code);
    if (attached === null || target === undefined) {
      this.discount += amount;
      this.warnings.push({ code: 'item_negative_as_discount' });
      return;
    }
    const { tax_code: taxCode, ...rest } = attached;
    this.items[target] =
      taxCode === undefined || taxCode === null ? rest : { ...rest, tax_code: taxCode };
    this.itemLines[target]?.push(index);
  }

  private item(line: ReadingLine, index: number, code: string | null): void {
    const items = this.items;
    const whole = Number.isInteger(line.quantity) && line.quantity >= 1;
    if (!whole) this.warnings.push({ code: 'quantity_not_whole', index: items.length });
    const quantity = Math.min(SCAN_MAX_QUANTITY, Math.max(1, Math.round(line.quantity) || 1));
    const unit = inMoney(line.unitMinor) ? line.unitMinor : null;
    if (line.taxCodeInferred === true) this.inferredBefore.add(items.length);
    this.itemOf.set(index, items.length);
    this.itemLines.push([index]);
    items.push({
      name: line.name,
      quantity,
      unit_minor: unit,
      line_minor: line.lineMinor,
      ...(code === null ? {} : { tax_code: code }),
    });
    if (line.name === '')
      this.warnings.push({ code: 'item_name_missing', index: items.length - 1 });
    this.lastWasItem = true;
  }

  /** Codes the checks already took from the table, then the ones the table settles here. */
  inferCodes(groups: readonly ScanDraftTaxGroup[], included: boolean | undefined): void {
    if (included !== undefined && groups.length > 0) {
      const { codes, inferred } = inferTaxCodes(this.items, groups, included);
      for (const i of inferred) {
        const item = at(this.items, i);
        const code = codes[i];
        if (code !== null && code !== undefined) this.items[i] = { ...item, tax_code: code };
        this.inferredBefore.add(i);
      }
    }
    for (const i of [...this.inferredBefore].sort((a, b) => a - b)) {
      this.warnings.push({ code: 'tax_code_inferred', index: i });
    }
  }
}

/**
 * The tax and the printed amount to pay; when only the total before tax was read, that total plus
 * the tax (`fromExcl`).
 */
function printedAmounts(
  totals: LayoutTotals,
  groups: readonly ScanDraftTaxGroup[],
): { tax: number; printed: number | undefined; fromExcl: boolean } {
  const groupTax = groups.reduce((n, g) => n + (g.tax_minor ?? 0), 0);
  const tax = inMoney(totals.taxMinor) ? totals.taxMinor : groupTax;
  const paid = [totals.totalMinor, totals.paymentMinor].find(inMoney);
  const excl = inMoney(totals.totalExclMinor) ? totals.totalExclMinor : null;
  const fromExcl = paid === undefined && excl !== null && tax > 0 && excl + tax <= MONEY_MAX_ABS;
  const printed = paid ?? (fromExcl ? excl + tax : (excl ?? undefined));
  return { tax, printed, fromExcl };
}

/**
 * False when the printed subtotal and the tax add up to the total: the tax is on top, even when a
 * line was missed. Null when they do not tell.
 */
function addsUpBeforeTax(
  totals: LayoutTotals,
  extras: Extras,
  tax: number,
  printed: number | undefined,
): false | null {
  const excl = totals.totalExclMinor;
  if (excl === null || tax <= 0 || printed === undefined) return null;
  return excl - extras.discount + extras.service + extras.tip + tax === printed ? false : null;
}

/** The printed subtotal minus the lines, when they differ in every way the receipt may count. */
function subtotalGap(
  totals: LayoutTotals,
  lines: number,
  extras: Extras,
  tax: number,
): number | null {
  const excl = totals.totalExclMinor;
  if (excl === null || !inMoney(excl)) return null;
  const fits = [lines, lines - extras.discount, lines + tax].includes(excl);
  return fits ? null : excl - lines;
}

/** Warns when there are no items, no total, or a total the items do not add up to. */
function totalWarnings(
  itemCount: number,
  total: number | null,
  sum: number,
  warnings: ScanWarning[],
): void {
  if (itemCount === 0) warnings.push({ code: 'no_items' });
  if (total === null) {
    warnings.push({ code: 'total_missing' });
    return;
  }
  if (sum === total) return;
  const difference = total - sum;
  warnings.push(
    Math.abs(difference) <= MONEY_MAX_ABS
      ? { code: 'total_mismatch', difference_minor: difference }
      : { code: 'total_mismatch' },
  );
}

/** The item count and savings of the receipt, when they are in range. */
function countAndSavings(totals: LayoutTotals): { item_count?: number; savings_minor?: number } {
  const count = totals.itemsSold;
  const savings = totals.savingsMinor;
  return {
    ...(count !== null && Number.isSafeInteger(count) && count >= 0 && count <= SCAN_MAX_ITEM_COUNT
      ? { item_count: count }
      : {}),
    ...(inMoney(savings) ? { savings_minor: savings } : {}),
  };
}

/** The tip, the fees, and the discounts of the whole receipt, each in the money range. */
interface Extras {
  readonly tip: number;
  readonly service: number;
  readonly discount: number;
}

function extrasOf(totals: LayoutTotals, couponsLeft: number): Extras {
  const money = (n: number | null): number => Math.min(MONEY_MAX_ABS, Math.max(0, n ?? 0));
  return {
    tip: money(totals.tipMinor),
    service: money(totals.serviceMinor),
    discount: money(couponsLeft + (totals.discountMinor ?? 0)),
  };
}

/**
 * D5: a receipt with a total and no item lines (a ride, a fee) is one line of its total, so the
 * draft still splits and checks.
 */
function totalOnly(built: DraftItems, totals: LayoutTotals, extras: Extras): void {
  const total = totals.totalMinor ?? totals.paymentMinor;
  if (!inMoney(total) || total === 0) return;
  const line = total + extras.discount - extras.service - extras.tip;
  if (line <= 0) return;
  built.items.push({ name: 'Total', quantity: 1, unit_minor: null, line_minor: line });
  built.itemLines.push([]);
}

/**
 * B1: a bill paid from credit on the account. When the balance before the bill, the bill's total
 * and the balance after it add up, the credit that paid the bill is a discount of the whole bill
 * and the total is what was left to pay: a bill of £25.00 on an account £49.88 in credit is £0.00
 * to pay, leaving £24.88 of credit. The sign of the opening balance is told by the sums alone
 * (suppliers print a credit with or without a minus). Totals that do not add up are kept as read.
 */
function withAccountCredit(totals: LayoutTotals): LayoutTotals {
  const { totalMinor: total, openingBalanceMinor: open, closingBalanceMinor: close } = totals;
  if (total === null || open === null || close === null || total <= 0) return totals;
  const credit = Math.abs(open);
  // The opening balance was a debt (charges added to it): no credit paid this bill.
  if (credit + total === close || credit - total !== -close) return totals;
  const used = Math.min(total, credit);
  if (used <= 0) return totals;
  return {
    ...totals,
    totalMinor: total - used,
    discountMinor: (totals.discountMinor ?? 0) + used,
  };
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
  const built = new DraftItems(reading.lines);
  const totals = withAccountCredit(reading.totals);
  const extras = extrasOf(totals, built.discount);
  if (built.items.length === 0) totalOnly(built, totals, extras);
  const { items, itemLines, warnings } = built;
  const groups = draftGroups(totals);
  const lines = items.reduce((n, i) => n + i.line_minor - (i.coupon_minor ?? 0), 0);
  const base = lines - extras.discount + extras.service + extras.tip;
  const { tax, printed, fromExcl } = printedAmounts(totals, groups);
  const knownNets = groups.flatMap((g) => (g.net_minor === undefined ? [] : [g.net_minor]));
  const nets = knownNets.length === groups.length ? knownNets : null;
  const mode = inferTaxMode({
    lines,
    base,
    tax,
    total: printed ?? null,
    groupNets: nets,
    stated: totals.taxIncludedStated ?? addsUpBeforeTax(totals, extras, tax, printed),
  });
  const included = mode.taxIncluded;
  if (mode.totalExcludesTax || fromExcl) warnings.push({ code: 'total_excludes_tax' });
  if (included === undefined && tax > 0) warnings.push({ code: 'tax_included_unknown' });
  built.inferCodes(groups, included);

  const total = mode.total !== null && inMoney(mode.total) ? mode.total : null;
  const sum = base + (included === true ? 0 : tax);
  totalWarnings(items.length, total, sum, warnings);
  const gap = subtotalGap(totals, lines, extras, tax);

  const parsed = ScanDraft.safeParse({
    currency: options.currency,
    items,
    tax_minor: tax,
    ...(included === undefined ? {} : { tax_included: included }),
    ...(extras.service > 0 ? { service_minor: extras.service } : {}),
    tip_minor: extras.tip,
    discount_minor: extras.discount,
    total_minor: total,
    ...(groups.length > 0 ? { tax_groups: groups } : {}),
    ...countAndSavings(totals),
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
      check_items: [],
      mean_confidence: null,
      subtotal_gap: null,
    };
  }
  return {
    draft: parsed.data,
    warnings: capped(warnings, parsed.data),
    mergeWarnings,
    item_lines: itemLines,
    item_positions: itemLines.map((indexes) => itemPosition(reading.lines, indexes)),
    ...confidenceOf(reading.lines, itemLines, parsed.data),
    subtotal_gap: gap,
  };
}

/** Fewer letters than this in an item name and the item is checked as one with no name. */
const NAME_MIN_LETTERS = 3;

/** The items to check and the mean confidence of the lines read. */
function confidenceOf(
  lines: readonly LayoutLine[],
  itemLines: readonly (readonly number[])[],
  draft: ScanDraft,
): Pick<LayoutScanDraft, 'check_items' | 'mean_confidence'> {
  // Low OCR confidence, letters read as digits, or a second reading of the amount that the
  // printed numbers did not settle (`3.49 3.99` on a line of one).
  const doubt = (line: LayoutLine | undefined): boolean =>
    line !== undefined &&
    ((line.confidence !== null && line.confidence < SCAN_TEXT_LOW_CONFIDENCE) ||
      line.corrected === true ||
      (line.altLineMinor !== null && line.altLineMinor !== line.lineMinor));
  // A name of fewer than three letters is no name (`mc`, a stray `I`).
  const nameless = (name: string | undefined): boolean =>
    (name ?? '').replace(/[^\p{L}]/gu, '').length < NAME_MIN_LETTERS;
  const checkItems = itemLines.flatMap((indexes, i) =>
    nameless(draft.items[i]?.name) || indexes.some((k) => doubt(lines[k])) ? [i] : [],
  );
  const known = lines.flatMap((l) => (l.confidence === null ? [] : [l.confidence]));
  const mean =
    known.length === 0 ? null : Math.round(known.reduce((n, c) => n + c, 0) / known.length);
  return { check_items: checkItems, mean_confidence: mean };
}
