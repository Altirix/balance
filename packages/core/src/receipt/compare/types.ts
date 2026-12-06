import type { ScanDraftItem, ScanWarning } from '@balance/schema';

/*
 * Compare of two readings of one receipt (the reader on the device and the reader on the
 * server). Both give a `ScanDraft`. The lines are aligned in receipt order, the totals blocks
 * are compared, and each draft is checked against its own printed numbers. Pure, integer money.
 */

/** Which draft: `a` and `b` are the first and second argument of the compare. */
export type CompareSide = 'a' | 'b';

/** A field of a line that can differ between the two readings. */
export type CompareField = 'name' | 'price' | 'quantity' | 'tax_code' | 'coupon';

/** A part of the totals block that can differ. */
export type CompareTotalsField =
  | 'currency'
  | 'tax'
  | 'tax_included'
  | 'service'
  | 'tip'
  | 'discount'
  | 'total'
  | 'tax_groups'
  | 'item_count'
  | 'savings';

/**
 * One aligned row. `equal`: both readings agree on every field. `different`: the lines are the
 * same line, read differently (`fields` names how). `only_a` and `only_b`: one reading has a line
 * that the other has not.
 */
export interface CompareRow {
  /** Stable for the same two drafts: `a3b4`, `a5` (only in A), `b7` (only in B). */
  readonly id: string;
  readonly kind: 'equal' | 'different' | 'only_a' | 'only_b';
  readonly a: ScanDraftItem | null;
  readonly b: ScanDraftItem | null;
  /** Position of the line in draft A, or null. */
  readonly aIndex: number | null;
  readonly bIndex: number | null;
  /** The fields that differ. Empty unless `different`. */
  readonly fields: readonly CompareField[];
}

/** What one draft says about itself. */
export interface DraftChecks {
  readonly lineCount: number;
  /** Sum of the lines after their coupons, minor units. */
  readonly linesTotal: number;
  /** The draft total as the receipt draft computes it (tax, tip, discount), or null. */
  readonly computedTotal: number | null;
  readonly printedTotal: number | null;
  /** Printed minus computed, or null when either is unknown. */
  readonly difference: number | null;
  readonly total: 'match' | 'mismatch' | 'no_total' | 'unreadable';
  /** Tax group, item count and savings checks that failed (`scanTaxWarnings` of core). */
  readonly warnings: readonly ScanWarning[];
  /** True when the lines add up to the printed total and no other check failed. */
  readonly balanced: boolean;
}

/** Which draft balances. `both` and `neither` leave the choice to the person. */
export type CompareSuggestion = CompareSide | 'both' | 'neither';

/** The result of `compareScanDrafts`. */
export interface CompareResult {
  readonly rows: readonly CompareRow[];
  readonly totals: { readonly differs: boolean; readonly fields: readonly CompareTotalsField[] };
  readonly checks: { readonly a: DraftChecks; readonly b: DraftChecks };
  readonly suggestion: CompareSuggestion;
  /** Number of rows of each kind. */
  readonly counts: {
    readonly equal: number;
    readonly different: number;
    readonly onlyA: number;
    readonly onlyB: number;
  };
}

/** What to do with one row: take a side, or drop it (a line only one reading has). */
export type RowChoice = CompareSide | 'drop';

/**
 * Choices for `mergeScanDrafts`. A row with no entry in `rows` takes `fallback`. Choosing the side
 * that lacks a line (or `drop`) leaves the line out.
 */
export interface MergeChoices {
  readonly rows: Readonly<Record<string, RowChoice>>;
  /** Whose totals block and tax table the merged draft takes. */
  readonly totals: CompareSide;
  readonly fallback: CompareSide;
}
