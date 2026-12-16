import { derivedUuid } from '../recurrence/sha256';
import type { BudgetRecord, ProjectionState } from '../projection/state';
import { PERCENT_TOTAL, resolveCategory, type CategorySpend, type Summary } from '../summary';

/**
 * Entity ID of a scope's budget (F15-A4, I22): the group budget when `categoryId` is null. The
 * same on every device, so two offline edits of one budget change one entity and the later wins
 * (D07). Change the label only together with a data migration.
 */
export function budgetEntityId(groupId: string, categoryId: string | null): string {
  return derivedUuid(['balance/budget/v1', groupId, categoryId ?? 'group'], 0);
}

/** The scope's existing budget ID (a restored group keeps mapped IDs), else the derived one. */
export function budgetIdFor(
  state: Pick<ProjectionState, 'groupId' | 'group' | 'budgets'>,
  categoryId: string | null,
): string {
  const existing = Object.values(state.budgets).find((b) => b.data.category_id === categoryId);
  return existing?.id ?? budgetEntityId(state.groupId ?? state.group?.id ?? '', categoryId);
}

/** Largest `percent` of a budget line: 100 times the budget, so the value stays a safe integer. */
export const MAX_BUDGET_PERCENT = 100 * PERCENT_TOTAL;

export interface BudgetProgress {
  readonly amount: number;
  /** Net spending of the month in the scope; refunds can take it below 0. */
  readonly spent: number;
  readonly remaining: number;
  /** Spending equal to the budget is not over. */
  readonly over: boolean;
  /** Spent part in hundredths of a percent, rounded down, up to `MAX_BUDGET_PERCENT`. */
  readonly percent: number;
}

export interface BudgetLine extends BudgetProgress {
  readonly budgetId: string;
  /** Null for the group budget. */
  readonly categoryId: string | null;
  /** Empty for the group budget. */
  readonly name: string;
  readonly icon: string;
  /** Name of the parent of a sub-category, else empty (D37). */
  readonly parentName: string;
}

export interface BudgetReport {
  readonly group: BudgetLine | null;
  /** By name, each sub-category right after its parent (D37). */
  readonly categories: readonly BudgetLine[];
}

/** Spending in a scope: a top-level category with its sub-categories, or one sub-category (D37). */
export function scopeSpent(
  state: Pick<ProjectionState, 'categories'>,
  byCategory: readonly CategorySpend[],
  scope: string,
): number {
  const { categoryId, parent } = resolveCategory(state, scope);
  const top = byCategory.find((c) => c.categoryId === (parent?.categoryId ?? categoryId));
  if (parent === null) return top?.total ?? 0;
  return top?.subcategories.find((c) => !c.remainder && c.categoryId === categoryId)?.total ?? 0;
}

/** Integer maths only. `amount` is above 0. */
export function budgetProgress(amount: number, spent: number): BudgetProgress {
  const ratio = (BigInt(Math.max(0, spent)) * BigInt(PERCENT_TOTAL)) / BigInt(Math.max(1, amount));
  const percent = Number(ratio < MAX_BUDGET_PERCENT ? ratio : MAX_BUDGET_PERCENT);
  return { amount, spent, remaining: amount - spent, over: spent > amount, percent };
}

/** Budgets that are not cleared: the group budget first, then by ID. */
export function liveBudgets(state: Pick<ProjectionState, 'budgets'>): BudgetRecord[] {
  const rank = (b: BudgetRecord) => (b.data.category_id === null ? '' : b.id);
  return Object.values(state.budgets)
    .filter((b) => !b.cleared)
    .sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

/**
 * Spending of one month (`summarize` of that month) against every budget (F15-A4). A budget
 * applies to every month. It reads the summary's category totals, so open receipts and deleted
 * expenses are left out the same way.
 */
export function budgetReport(
  state: Pick<ProjectionState, 'budgets' | 'categories'>,
  month: Pick<Summary, 'total' | 'byCategory'>,
): BudgetReport {
  const lines = liveBudgets(state).map((budget): BudgetLine => {
    const scope = budget.data.category_id;
    const info = scope === null ? null : resolveCategory(state, scope);
    const spent = scope === null ? month.total : scopeSpent(state, month.byCategory, scope);
    return {
      ...budgetProgress(budget.data.amount, spent),
      budgetId: budget.id,
      categoryId: scope,
      name: info?.name ?? '',
      icon: info?.icon ?? '',
      parentName: info?.parent?.name ?? '',
    };
  });
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  // By the top-level name, the parent itself before its sub-categories, then by name.
  const top = (l: BudgetLine) => (l.parentName === '' ? l.name : l.parentName);
  const own = (l: BudgetLine) => (l.parentName === '' ? '' : l.name);
  const compare = (a: BudgetLine, b: BudgetLine) => order(top(a), top(b)) || order(own(a), own(b));
  return {
    group: lines.find((l) => l.categoryId === null) ?? null,
    categories: lines.filter((l) => l.categoryId !== null).sort(compare),
  };
}
