import type { CategoryColor } from '@balance/schema';

/**
 * Date range of a summary. Both ends are inclusive `YYYY-MM-DD` calendar dates in the group time
 * zone (D28). `null` means open on that side.
 */
export interface SummaryRange {
  readonly from: string | null;
  readonly to: string | null;
}

/** Options of `summarize`. */
export interface SummaryOptions {
  /**
   * When true (default), `byMonth` has one entry for every month between the first and last month,
   * with 0 for months without spending. When false, only months with expenses appear.
   */
  readonly fillEmptyMonths?: boolean;
}

/**
 * Spending of one sub-category inside its top-level category (D37), or the remainder: expenses
 * filed under the top-level category itself.
 */
export interface SubcategorySpend {
  /** Seed id or custom category id of the sub-category. For the remainder, the parent's id. */
  readonly categoryId: string;
  readonly name: string;
  /** One emoji or short icon key. */
  readonly icon: string;
  readonly color: CategoryColor;
  /** Net spending in base minor units. Refunds reduce it, so it can be negative. */
  readonly total: number;
  /**
   * Share in hundredths of a percent (10000 = 100.00%) among the entries of the same list: the
   * top-level categories of the summary, or the entries of one breakdown. Only entries with a
   * positive total get a share. The shares sum to exactly 10000 when any entry is positive, and to
   * 0 otherwise.
   */
  readonly percent: number;
  /** Number of non-deleted expenses in the category and range. */
  readonly count: number;
  /** True for the remainder entry of a breakdown: expenses filed under the parent itself. */
  readonly remainder: boolean;
}

/**
 * Spending of one top-level category. The spending of its sub-categories counts in it (D37), and
 * `subcategories` breaks it down.
 */
export interface CategorySpend extends Omit<SubcategorySpend, 'remainder'> {
  /**
   * The breakdown by sub-category, when a sub-category of this category has expenses in the range:
   * one entry for each such sub-category, largest total first (ties: id order), then the
   * remainder, when expenses are filed under this category itself. The totals and counts sum to
   * those of the category. `percent` is the share within this category, on the same rule as the
   * category shares. Empty when no sub-category has expenses in the range.
   */
  readonly subcategories: readonly SubcategorySpend[];
}

/** What one member paid and owes in a range. */
export interface MemberSpend {
  readonly memberId: string;
  readonly name: string;
  /** Sum of the member's share base amounts: what the spending cost this member. */
  readonly share: number;
  /** Sum of the member's payer base amounts: what the member paid out. */
  readonly paid: number;
}

/** Spending of one calendar month. */
export interface MonthSpend {
  /** `YYYY-MM`, the month of the expense date in the group time zone. */
  readonly month: string;
  readonly total: number;
}

/** Spending of one day that has expenses. */
export interface DaySpend {
  /** `YYYY-MM-DD`, the expense date in the group time zone. */
  readonly date: string;
  /** Net spending of the day: refunds reduce it, so it can be 0 or below. */
  readonly total: number;
  /** Number of expenses dated that day. */
  readonly count: number;
}

/** Result of `summarize`. Every amount is an integer in minor units of the base currency. */
export interface Summary {
  readonly currency: string;
  /** Net spending: all expense base amounts in the range. Settlements are not spending. */
  readonly total: number;
  /** Number of non-deleted expenses in the range. */
  readonly count: number;
  /** Top-level categories, largest total first. Ties: category id order. */
  readonly byCategory: readonly CategorySpend[];
  /** Member ID order (G5). */
  readonly byMember: readonly MemberSpend[];
  /** Oldest month first. */
  readonly byMonth: readonly MonthSpend[];
  /** Days with at least one counted expense, oldest first. Days with none are left out. */
  readonly byDay: readonly DaySpend[];
}
