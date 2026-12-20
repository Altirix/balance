/*
 * Types of the coded item layout reader (layout.ts), the page merge (merge.ts), and the receipt
 * checks (checks.ts).
 */

import type { LinePlace, PagePoint, StripPlacement } from './position';

/** One item or coupon line. Amounts are signed minor units: a coupon is negative. */
export interface LayoutLine {
  readonly name: string;
  /** The shop's item number (digits only, at most 8), or null. */
  readonly itemNumber: string | null;
  readonly quantity: number;
  readonly unitMinor: number | null;
  readonly lineMinor: number;
  /**
   * Another reading of the line amount (quantity times unit price, or the same line in another
   * photo) that the checks may choose.
   */
  readonly altLineMinor: number | null;
  readonly taxCode: string | null;
  /** No code was read: the checks took it from the tax table. */
  readonly taxCodeInferred?: boolean;
  /** For a coupon: index of the item above it, in the same list. */
  readonly discountOf: number | null;
  /** Lowest OCR confidence of its rows (0 to 100), or null. */
  readonly confidence: number | null;
  /** OCR line indexes of its page. */
  readonly sourceLines: readonly number[];
  readonly page: number;
  /** Where two photos overlap only one has it: the checks keep or drop it. */
  readonly doubtful: boolean;
  /**
   * A second copy of a line two photos read where they meet (one printed line, or two equal
   * lines): kept only when the printed numbers need it.
   */
  readonly speculative?: boolean;
  /** The box of its rows on its photo, normalised; a shared line keeps the better placed one. */
  readonly place?: LinePlace | null;
  /** The amount was read only after fixing OCR letters in it (`9.5O`, `S3.99`). */
  readonly corrected?: boolean;
}

/** One row of a printed tax table ("A 20.00% 163.74 32.74"); rate in basis points. */
export interface LayoutTaxGroup {
  readonly code: string | null;
  readonly rateBasisPoints: number | null;
  readonly netMinor: number | null;
  readonly taxMinor: number | null;
  readonly grossMinor: number | null;
}

/** The totals block of a receipt. Every field is null when it was not read. */
export interface LayoutTotals {
  /** The amount to pay, tax included. */
  readonly totalMinor: number | null;
  readonly totalExclMinor: number | null;
  readonly taxMinor: number | null;
  readonly paymentMinor: number | null;
  /** The printed count of items ("TOTAL NUMBER OF ITEMS SOLD = 45"). */
  readonly itemsSold: number | null;
  readonly savingsMinor: number | null;
  readonly couponCount: number | null;
  /** Tip, service and fee rows above the total, added up. */
  readonly tipMinor: number | null;
  readonly serviceMinor: number | null;
  /** Discounts of the whole receipt, positive. */
  readonly discountMinor: number | null;
  /** B1: the balance before the bill, signed as printed (suppliers print a credit either way). */
  readonly openingBalanceMinor: number | null;
  /** B1: the balance after the bill, what the account owes: a credit is negative. */
  readonly closingBalanceMinor: number | null;
  /** A tax row says the tax is in the prices ("incl. VAT 1.68"). */
  readonly taxIncludedStated: true | null;
  readonly taxGroups: readonly LayoutTaxGroup[];
}

/** What the reader got from one photo. */
export interface ReceiptLayoutPage {
  readonly lines: readonly LayoutLine[];
  readonly totals: LayoutTotals;
  /** The page shows the end of the item list (a total, payment, or tax table). */
  readonly hasEnd: boolean;
  /** OCR lines in or under the item list that were read as no part of it. */
  readonly unread?: readonly number[];
  /** Currencies printed with the line amounts and the total (ISO codes). */
  readonly currencies?: readonly string[];
  /** Height over width of the picture read. */
  readonly aspect?: number | null;
  /** The bottom of the totals block, normalised (04 Algorithms 3.12), or null. */
  readonly totalsEnd?: number | null;
}

type ReceiptLayoutWarningCode =
  | 'pages_not_overlapping'
  | 'page_empty'
  | 'seam_ambiguous'
  | 'seam_line_kept'
  | 'seam_line_dropped'
  | 'seam_line_split'
  | 'line_not_item'
  | 'items_sold_mismatch'
  | 'total_mismatch'
  | 'totals_inconsistent'
  | 'payment_mismatch'
  | 'tax_group_mismatch'
  | 'coupon_count_mismatch'
  | 'savings_mismatch'
  | 'tax_code_missing'
  | 'tax_code_repaired'
  | 'line_amount_repaired'
  | 'total_missing'
  | 'tax_mode_unknown'
  | 'coupon_unlinked'
  | 'total_derived'
  | 'tax_table_code_repaired'
  | 'line_unnumbered_dropped'
  | 'page_redundant';

/** One warning, with the exact numbers. `message` is plain English for the review screen. */
export interface ReceiptLayoutWarning {
  readonly code: ReceiptLayoutWarningCode;
  readonly message: string;
  /** Pages (0-based photo indexes in the input order) the warning is about. */
  readonly pages?: readonly number[];
  readonly line?: number;
  readonly taxCode?: string;
  /** The printed value. */
  readonly expected?: number;
  /** The value from the lines. */
  readonly actual?: number;
  /** `expected - actual`. */
  readonly difference?: number;
}

export interface LayoutCheck {
  readonly name:
    'items_sold' | 'total' | 'totals' | 'payment' | 'tax_group' | 'coupon_count' | 'savings';
  readonly taxCode?: string;
  readonly expected: number;
  readonly actual: number;
  readonly ok: boolean;
}

export interface LayoutCheckResult {
  /** The lines after the repairs (doubtful lines that were dropped are gone). */
  readonly lines: readonly LayoutLine[];
  /**
   * True when the line prices include the tax (the lines add up to the amount paid), false when
   * the tax is added on top (the lines add up to the total before tax). Null when unknown.
   */
  readonly pricesIncludeTax: boolean | null;
  readonly checks: readonly LayoutCheck[];
  readonly warnings: readonly ReceiptLayoutWarning[];
}

/** How two photos join. */
export interface LayoutSeam {
  /** Page above and page below (input indexes). */
  readonly above: number;
  readonly below: number;
  /** Lines matched between the two photos. 0 when they do not overlap. */
  readonly matched: number;
  readonly score: number;
}

/** Result of `mergeReceiptPages`. */
export interface MergedReceipt extends LayoutCheckResult {
  readonly totals: LayoutTotals;
  /** Input page indexes, top of the receipt first. */
  readonly order: readonly number[];
  readonly seams: readonly LayoutSeam[];
  /**
   * Where each photo with lines sits in the joined view of the receipt, top first, from the
   * overlaps (04 Algorithms 3.12). Photos without a known size are left out.
   */
  readonly placements: readonly StripPlacement[];
  /** The bottom of the totals block on the receipt, or null when no photo read a total. */
  readonly totalsEnd: PagePoint | null;
}

/** The number fields of the totals block, for code that treats them all alike. */
export const TOTAL_NUMBER_FIELDS = [
  'totalMinor',
  'totalExclMinor',
  'taxMinor',
  'paymentMinor',
  'itemsSold',
  'savingsMinor',
  'couponCount',
  'tipMinor',
  'serviceMinor',
  'discountMinor',
  'openingBalanceMinor',
  'closingBalanceMinor',
] as const satisfies readonly (keyof LayoutTotals)[];

/** A totals block with nothing read. */
export const EMPTY_TOTALS: LayoutTotals = {
  totalMinor: null,
  totalExclMinor: null,
  taxMinor: null,
  paymentMinor: null,
  itemsSold: null,
  savingsMinor: null,
  couponCount: null,
  tipMinor: null,
  serviceMinor: null,
  discountMinor: null,
  openingBalanceMinor: null,
  closingBalanceMinor: null,
  taxIncludedStated: null,
  taxGroups: [],
};

/**
 * A totals block from a reading of each number field, the tax table, and the totals of the
 * readings it joins (any of them may state that the tax is in the prices).
 */
export function totalsOf(
  value: (field: (typeof TOTAL_NUMBER_FIELDS)[number]) => number | null,
  taxGroups: readonly LayoutTaxGroup[],
  joined: readonly LayoutTotals[],
): LayoutTotals {
  const totals: { -readonly [K in keyof LayoutTotals]: LayoutTotals[K] } = {
    ...EMPTY_TOTALS,
    taxGroups,
    taxIncludedStated: joined.some((t) => t.taxIncludedStated === true) ? true : null,
  };
  for (const field of TOTAL_NUMBER_FIELDS) totals[field] = value(field);
  return totals;
}
