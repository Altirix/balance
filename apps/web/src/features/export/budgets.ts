import { budgetReport, summarize, type ProjectionState, type SummaryRange } from '@balance/core';
import { wholeMonthOf } from '../budget/month';
import { t } from '../../i18n';

/** One budget with the spending of the chosen period. Integer minor units of the group currency. */
export interface BudgetRow {
  /** Name of the category, or the word for the whole group. */
  readonly name: string;
  /** Budget per month. */
  readonly amount: number;
  /** Net spending of the month, 0 or more. Null when the period is not one whole month. */
  readonly spent: number | null;
  /** `amount - spent`, below 0 when over. Null when the period is not one whole month. */
  readonly remaining: number | null;
  readonly over: boolean;
}

/** Budgets of the group for a period. `month` is `YYYY-MM` when the period is one whole month. */
export interface BudgetRows {
  readonly month: string | null;
  readonly rows: readonly BudgetRow[];
}

/**
 * The budgets that the Summaries screen shows, as rows for the exports. A budget is monthly, so
 * spending is compared only when `range` is one whole calendar month. Else the rows hold the
 * budget amounts alone. The numbers come from the core `summarize` and `budgetReport`.
 */
export function budgetRows(state: ProjectionState, range: SummaryRange): BudgetRows {
  const month = wholeMonthOf(range);
  const report = budgetReport(
    state,
    month === null ? { total: 0, byCategory: [] } : summarize(state, range),
  );
  const lines = [...(report.group === null ? [] : [report.group]), ...report.categories];
  return {
    month,
    rows: lines.map((line) => ({
      name: line.categoryId === null ? t.budget.groupName : line.name,
      amount: line.amount,
      spent: month === null ? null : Math.max(0, line.spent),
      remaining: month === null ? null : line.remaining,
      over: month === null ? false : line.over,
    })),
  };
}
