/*
 * Types of the coded item layout reader (layout.ts), the page merge (merge.ts), and the receipt
 * checks (checks.ts). These are the parser's own types: a thin mapping to the scan draft of the
 * schema is a separate step.
 *
 * Amounts are signed integer minor units. A coupon is a line with a negative amount.
 */

import type { LinePlace, PagePoint, StripPlacement } from './position';

/** One item or coupon line of a receipt. */
export interface LayoutLine {
  /** Item name as printed (cleaned). Empty when no name row was read. */
  readonly name: string;
  /** The shop's item number printed with the line (digits only, at most 8), or null. */
  readonly itemNumber: string | null;
  readonly quantity: number;
  /** Unit price (positive), when printed. */
  readonly unitMinor: number | null;
  /** Signed line amount. Negative for a coupon or a discount line. */
  readonly lineMinor: number;
  /**
   * Another reading of the line amount, when two readings disagree: the quantity times the unit
   * price on the same row, or the same line in another photo. The checks may choose it.
   */
  readonly altLineMinor: number | null;
  /** Tax code letter printed after the amount ("A", "Z"), or null when none was read. */
  readonly taxCode: string | null;
  /** True when no code was read and the checks took it from the tax table. */
  readonly taxCodeInferred?: boolean;
  /** For a coupon: index (in the same list) of the item it belongs to, the item above it. */
  readonly discountOf: number | null;
  /** Lowest OCR confidence of its rows (0 to 100), or null. */
  readonly confidence: number | null;
  /** OCR line indexes (of its page) it came from. */
  readonly sourceLines: readonly number[];
  /** Index of the page (photo) it was read from. 0 for a single page. */
  readonly page: number;
  /**
   * True when the line sits where two photos overlap and only one of them has it. The checks
   * keep or drop it.
   */
  readonly doubtful: boolean;
  /**
   * True for a second copy of a line that two photos read where they meet: the photos may show
   * one printed line, or two equal lines one under the other. The checks keep the copy only when
   * the printed numbers need it.
   */
  readonly speculative?: boolean;
  /**
   * Where the line was read: the photo and the box of all its rows on that photo's processed
   * picture, normalised. Absent or null when the OCR gave no boxes or no picture size. A line
   * that two photos share keeps the better placed reading (farther from the photo edge).
   */
  readonly place?: LinePlace | null;
  /** True when the amount was read only after fixing OCR letters in it (`9.5O`, `S3.99`). */
  readonly corrected?: boolean;
}

/** One row of a printed tax summary table ("A 20.00% 163.74 32.74"). */
export interface LayoutTaxGroup {
  /** The code letter of the group, or null when it was not read. */
  readonly code: string | null;
  /** Rate in basis points (20.00% is 2000), or null. */
  readonly rateBasisPoints: number | null;
  /** Amount before tax, or null. */
  readonly netMinor: number | null;
  readonly taxMinor: number | null;
  /** Amount with the tax, or null. */
  readonly grossMinor: number | null;
}

/** The totals block of a receipt. Every field is null when it was not read. */
export interface LayoutTotals {
  /** The amount to pay, tax included ("TOTAL (INCL VAT)", "TOTAL"). */
  readonly totalMinor: number | null;
  /** The total before tax ("TOTAL (EXCL VAT)"). */
  readonly totalExclMinor: number | null;
  /** The tax amount ("VAT Amount"). */
  readonly taxMinor: number | null;
  /** The amount of the payment row ("MasterCard 454.75"). Only the amount is kept. */
  readonly paymentMinor: number | null;
  /** The printed count of items ("TOTAL NUMBER OF ITEMS SOLD = 45"). */
  readonly itemsSold: number | null;
  /** The printed savings ("Savings: 50.00"). Positive. */
  readonly savingsMinor: number | null;
  /** The printed count of coupons ("11 Coupon(s)"). */
  readonly couponCount: number | null;
  /** The tip rows above the total, added up ("Tip 16.00"). */
  readonly tipMinor: number | null;
  /** Service charges and fees above the total, added up ("Service Charge 12.5% 6.93"). */
  readonly serviceMinor: number | null;
  /** Discounts of the whole receipt, under the item list ("Store Coupon 3.00-"). Positive. */
  readonly discountMinor: number | null;
  /**
   * B1: the account balance of a bill before it ("Balance brought forward -£49.88"), signed as
   * printed. Suppliers print a credit with a minus or as a plain amount, so only the sums tell.
   */
  readonly openingBalanceMinor: number | null;
  /** B1: the account balance after the bill, what the account owes: a credit is negative. */
  readonly closingBalanceMinor: number | null;
  /** True when a tax row says the tax is in the prices ("incl. VAT 1.68"), else null. */
  readonly taxIncludedStated: true | null;
  readonly taxGroups: readonly LayoutTaxGroup[];
}

/** What the reader got from one photo. */
export interface ReceiptLayoutPage {
  /** Item and coupon lines, top to bottom. */
  readonly lines: readonly LayoutLine[];
  readonly totals: LayoutTotals;
  /** True when the page shows the end of the item list (a total, payment, or tax table). */
  readonly hasEnd: boolean;
  /** OCR lines in or under the item list that were read as no part of it. */
  readonly unread?: readonly number[];
  /** Currencies printed with the line amounts and the total (ISO codes). */
  readonly currencies?: readonly string[];
  /** Height over width of the picture read, when its size is known. */
  readonly aspect?: number | null;
  /**
   * The bottom of the totals block on this photo, normalised (0 top, 1 bottom): the row of the
   * printed total and the totals rows right under it (04 Algorithms 3.12). Null when no total was
   * read or the picture has no size.
   */
  readonly totalsEnd?: number | null;
}

type ReceiptLayoutWarningCode =
  /** Two neighbouring photos share no run of lines: something may be missing between them. */
  | 'pages_not_overlapping'
  /** A photo could not be placed (no line of it was read). */
  | 'page_empty'
  /** More than one overlap of two photos fits; the checks chose one. */
  | 'seam_ambiguous'
  /** A line seen in only one of two overlapping photos was kept. */
  | 'seam_line_kept'
  /** A line seen in only one of two overlapping photos was dropped. */
  | 'seam_line_dropped'
  /** A line read once where two photos meet is listed twice: the printed numbers need it. */
  | 'seam_line_split'
  /** A price with no name, or the total read again as a line, was left out by the numbers. */
  | 'line_not_item'
  /** The count of items differs from the printed count. */
  | 'items_sold_mismatch'
  /** The lines do not add up to the printed total. */
  | 'total_mismatch'
  /** The printed total before tax plus the tax is not the printed total. */
  | 'totals_inconsistent'
  /** The payment amount is not the printed total. */
  | 'payment_mismatch'
  /** The lines of one tax code do not add up to its row in the tax table. */
  | 'tax_group_mismatch'
  /** The coupon count differs from the printed count. */
  | 'coupon_count_mismatch'
  /** The coupons do not add up to the printed savings. */
  | 'savings_mismatch'
  /** A line has no tax code and the table does not tell which one it is. */
  | 'tax_code_missing'
  /** A line got the only tax code that makes the tax table balance. */
  | 'tax_code_repaired'
  /** A line amount was replaced by its other reading because that makes the checks pass. */
  | 'line_amount_repaired'
  /** No printed total was read. */
  | 'total_missing'
  /** The numbers do not tell whether the prices include the tax. */
  | 'tax_mode_unknown'
  /** A coupon has no item above it. */
  | 'coupon_unlinked'
  /**
   * The printed total was not read (or not readably): it is the total before tax plus the tax,
   * which the payment or the tax table confirms.
   */
  | 'total_derived'
  /** A code of the tax table was read as a letter no line has; it is the code the lines have. */
  | 'tax_table_code_repaired'
  /**
   * On a receipt that prints an item number on its lines, a line read with no number in one
   * photo only was left out: most likely noise, a size or weight row, or half of a line.
   */
  | 'line_unnumbered_dropped'
  /** A photo showed no line that the other photos do not show: it only confirmed their readings. */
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
