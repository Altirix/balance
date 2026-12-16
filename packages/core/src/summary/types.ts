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
  /**
   * Maps an expense `category_id` to another id before the lookup, for example a legacy fixed
   * category UUID to a seed id. Ids that are not in the map are used as they are.
   */
  readonly categoryAliases?: ReadonlyMap<string, string>;
}

/** Spending of one category. */
export interface CategorySpend {
  /** Seed id, custom category id, or "other". */
  readonly categoryId: string;
  readonly name: string;
  /** One emoji or short icon key. */
  readonly icon: string;
  readonly color: CategoryColor;
  /** Net spending in base minor units. Refunds reduce it, so it can be negative. */
  readonly total: number;
  /**
   * Share of the category in hundredths of a percent (10000 = 100.00%). Only categories with a
   * positive total get a share. The shares sum to exactly 10000 when any category is positive,
   * and to 0 otherwise.
   */
  readonly percent: number;
  /** Number of non-deleted expenses in the category and range. */
  readonly count: number;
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

/** Result of `summarize`. Every amount is an integer in minor units of the base currency. */
export interface Summary {
  readonly currency: string;
  /** Net spending: all expense base amounts in the range. Settlements are not spending. */
  readonly total: number;
  /** Number of non-deleted expenses in the range. */
  readonly count: number;
  /** Largest total first. Ties: category id order. */
  readonly byCategory: readonly CategorySpend[];
  /** Member ID order (G5). */
  readonly byMember: readonly MemberSpend[];
  /** Oldest month first. */
  readonly byMonth: readonly MonthSpend[];
}
