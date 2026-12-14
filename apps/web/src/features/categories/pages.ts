import {
  budgetReport,
  resolveCategory,
  summarize,
  type BudgetLine,
  type ProjectionState,
  type Summary,
} from '@balance/core';
import {
  categoryById,
  DEFAULT_CATEGORIES,
  isSeedCategory,
  seedSubcategories,
} from '@balance/schema';
import { formatAmount } from '../currency/format';
import { rangeFor } from '../summary/range';
import { t } from '../../i18n';
import { isHiddenCategory, liveCategories, liveSubcategories } from './view';

/*
 * The model of the category pages (gap 97, boards Categories, CategoryDetail, CategoryBudget,
 * CategoriesGroupBudget): the rows of the list with their meta lines, and the budget of a
 * category with this month's spending. Budgets are monthly (user, 13 Dec).
 */

type State = ProjectionState;

/** This month's spending and budgets, read once for a page. */
export interface MonthBudgets {
  currency: string;
  /** Spending of this month, each top-level category with its sub-categories rolled in. */
  month: Summary;
  group: BudgetLine | null;
  byCategory: ReadonlyMap<string, BudgetLine>;
}

export function monthBudgets(state: State, today: string): MonthBudgets {
  const month = summarize(state, rangeFor('thisMonth', today, { from: '', to: '' }));
  const report = budgetReport(state, month);
  return {
    currency: month.currency,
    month,
    group: report.group,
    byCategory: new Map(
      report.categories.flatMap((line) =>
        line.categoryId === null ? [] : [[line.categoryId, line] as const],
      ),
    ),
  };
}

/** This month's spending in a top-level category, its sub-categories included. */
export function spentThisMonth(state: State, budgets: MonthBudgets, id: string): number {
  // The summary names a built-in category by its seed id, not the stored ID.
  const key = resolveCategory(state, id).categoryId;
  return budgets.month.byCategory.find((c) => c.categoryId === key)?.total ?? 0;
}

/** "€300 a month · €279.20 used". */
function budgetUsed(line: BudgetLine, currency: string): string {
  const p = t.categories.pages;
  return p.used(
    p.aMonth(formatAmount(line.amount, currency)),
    formatAmount(Math.max(0, line.spent), currency),
  );
}

/** The Monthly budget row: "€12 · €15.60 used, €3.60 over", or "Not set". */
export function budgetRowMeta(line: BudgetLine | undefined, currency: string): string {
  const p = t.categories.pages;
  if (line === undefined) return p.notSet;
  const spent = formatAmount(Math.max(0, line.spent), currency);
  const rest = line.over
    ? p.over(formatAmount(-line.remaining, currency))
    : p.left(formatAmount(line.remaining, currency));
  return p.budgetMeta(formatAmount(line.amount, currency), spent, rest);
}

export interface CategoryListRow {
  /** Stored category ID. */
  id: string;
  name: string;
  meta: string | null;
}

/** Number of sub-categories of a top-level category: built-in ones and the group's own. */
function subCount(state: State, id: string): number {
  const seeds = isSeedCategory(id) ? seedSubcategories(categoryById(id).id).length : 0;
  return seeds + liveSubcategories(state, id).length;
}

/**
 * A built-in category's line (board Categories): "6 sub-categories · €12 a month", or with no
 * sub-categories "€300 a month · €279.20 used"; nothing for neither.
 */
function builtInMeta(state: State, budgets: MonthBudgets, id: string): string | null {
  const p = t.categories.pages;
  const subs = subCount(state, id);
  const line = budgets.byCategory.get(id);
  if (subs === 0) return line === undefined ? null : budgetUsed(line, budgets.currency);
  const count = p.subCount(subs);
  return line === undefined
    ? count
    : p.join(count, p.aMonth(formatAmount(line.amount, budgets.currency)));
}

/** The built-in top-level categories, in their order. */
export function builtInRows(state: State, budgets: MonthBudgets): CategoryListRow[] {
  return DEFAULT_CATEGORIES.map((seed) => ({
    id: seed.entityId,
    name: seed.label,
    meta: builtInMeta(state, budgets, seed.entityId),
  }));
}

/**
 * The group's own categories, by name (board Categories): a sub-category says where it is ("in
 * Entertainment"), a top-level one "yours" and its budget, or "no budget".
 */
export function ownRows(state: State, budgets: MonthBudgets): CategoryListRow[] {
  const p = t.categories.pages;
  // A sub-category of an archived parent is listed under Archived instead (D37).
  const shown = liveCategories(state).filter((category) => !isHiddenCategory(state, category.id));
  return shown.map((category) => {
    const parentId = category.data.parent_id;
    if (parentId !== undefined) {
      const parent = state.categories[parentId]?.data.name ?? categoryById(parentId).label;
      return { id: category.id, name: category.data.name, meta: p.inParent(parent) };
    }
    const line = budgets.byCategory.get(category.id);
    return {
      id: category.id,
      name: category.data.name,
      meta: p.join(p.yours, line === undefined ? p.noBudget : budgetUsed(line, budgets.currency)),
    };
  });
}

/** The Whole group row: "€800 a month · €652.07 used", or "No budget". */
export function groupRowMeta(budgets: MonthBudgets): string {
  return budgets.group === null
    ? t.categories.pages.noBudgetYet
    : budgetUsed(budgets.group, budgets.currency);
}
