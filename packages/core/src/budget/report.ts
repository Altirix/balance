import { categoryById, isSeedCategory } from '@balance/schema';
import { PERCENT_TOTAL } from '../summary/constants';
import type { Summary } from '../summary/types';
import type { BudgetRecord, ProjectionState } from '../projection/state';

/** Spending of one month against one budget. Integers in minor units of the base currency. */
export interface BudgetProgress {
  readonly amount: number;
  /** Net spending of the month in the scope. Refunds reduce it, so it can be below 0. */
  readonly spent: number;
  /** `amount - spent`. Below 0 when the month is over budget. */
  readonly remaining: number;
  /** True when `spent` is above `amount`. Spending equal to the budget is not over. */
  readonly over: boolean;
  /**
   * Spent part of the budget in hundredths of a percent, rounded down: 10000 is 100.00%. 0 when
   * nothing is spent. It can pass 10000, up to `MAX_BUDGET_PERCENT`. A bar caps it at 10000.
   */
  readonly percent: number;
}

/** One line of the budget report. */
export interface BudgetLine extends BudgetProgress {
  readonly budgetId: string;
  /** Null for the group budget. Else the stored `category_id`. */
  readonly categoryId: string | null;
  /** Category name and icon. Empty for the group budget. */
  readonly name: string;
  readonly icon: string;
}

/** Budgets of one month: the group budget, then category budgets by name. */
export interface BudgetReport {
  readonly group: BudgetLine | null;
  readonly categories: readonly BudgetLine[];
}

/** Largest `percent` of a budget line: 100 times the budget. Keeps the value a safe integer. */
export const MAX_BUDGET_PERCENT = 100 * PERCENT_TOTAL;

/** Compares `spent` with `amount` using integer math only. `amount` is above 0. */
export function budgetProgress(amount: number, spent: number): BudgetProgress {
  const ratio = (BigInt(Math.max(0, spent)) * BigInt(PERCENT_TOTAL)) / BigInt(Math.max(1, amount));
  const percent = Number(ratio < BigInt(MAX_BUDGET_PERCENT) ? ratio : BigInt(MAX_BUDGET_PERCENT));
  return { amount, spent, remaining: amount - spent, over: spent > amount, percent };
}

/** Budgets that are not cleared, in a stable order: the group budget first, then by ID. */
export function liveBudgets(state: Pick<ProjectionState, 'budgets'>): BudgetRecord[] {
  return Object.values(state.budgets)
    .filter((b) => !b.cleared)
    .sort((a, b) =>
      a.data.category_id === null ? -1 : b.data.category_id === null ? 1 : a.id < b.id ? -1 : 1,
    );
}

/** The summary key and display of a stored category ID, as `summarize` resolves it. */
function categoryOf(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): { key: string; name: string; icon: string } {
  const custom = isSeedCategory(id) ? undefined : state.categories[id];
  if (custom !== undefined) return { key: id, name: custom.data.name, icon: custom.data.icon };
  const seed = categoryById(id);
  return { key: seed.id, name: seed.label, icon: seed.icon };
}

/**
 * Spending against the budgets (F15-A4). `month` is the `summarize` result for one calendar
 * month. A budget applies to every month, so the same amounts serve any month. A category budget
 * compares with the category total of the summary, so open receipts and deleted expenses are left
 * out in the same way.
 */
export function budgetReport(
  state: Pick<ProjectionState, 'budgets' | 'categories'>,
  month: Pick<Summary, 'total' | 'byCategory'>,
): BudgetReport {
  let group: BudgetLine | null = null;
  const categories: BudgetLine[] = [];
  for (const budget of liveBudgets(state)) {
    const scope = budget.data.category_id;
    if (scope === null) {
      group = {
        ...budgetProgress(budget.data.amount, month.total),
        budgetId: budget.id,
        categoryId: null,
        name: '',
        icon: '',
      };
      continue;
    }
    const info = categoryOf(state, scope);
    const spent = month.byCategory.find((c) => c.categoryId === info.key)?.total ?? 0;
    categories.push({
      ...budgetProgress(budget.data.amount, spent),
      budgetId: budget.id,
      categoryId: scope,
      name: info.name,
      icon: info.icon,
    });
  }
  categories.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { group, categories };
}
