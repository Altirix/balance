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
import {
  archivedCategories,
  isHiddenCategory,
  liveCategories,
  liveSubcategories,
  parentChoices,
} from './view';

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

/** This month's spending in a category: a top-level one with its sub-categories included. */
export function spentThisMonth(state: State, budgets: MonthBudgets, id: string): number {
  // The summary names a built-in category by its seed id, not the stored ID.
  const info = resolveCategory(state, id);
  const top = budgets.month.byCategory.find(
    (c) => c.categoryId === (info.parent ?? info).categoryId,
  );
  if (info.parent === null) return top?.total ?? 0;
  return top?.subcategories.find((s) => s.categoryId === info.categoryId)?.total ?? 0;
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

/** "6 sub-categories · €12 a month", or "6 sub-categories" with no budget. */
function withSubs(budgets: MonthBudgets, id: string, subs: number): string {
  const p = t.categories.pages;
  const line = budgets.byCategory.get(id);
  const count = p.subCount(subs);
  return line === undefined
    ? count
    : p.join(count, p.aMonth(formatAmount(line.amount, budgets.currency)));
}

/**
 * A built-in category's line (board Categories): "6 sub-categories · €12 a month", or with no
 * sub-categories "€300 a month · €279.20 used"; nothing for neither.
 */
function builtInMeta(state: State, budgets: MonthBudgets, id: string): string | null {
  const subs = subCount(state, id);
  if (subs > 0) return withSubs(budgets, id, subs);
  const line = budgets.byCategory.get(id);
  return line === undefined ? null : budgetUsed(line, budgets.currency);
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
 * The group's own categories, by name (boards Categories, CategoriesLimit): a sub-category says
 * where it is ("in Entertainment"), a top-level one with sub-categories counts them ("2
 * sub-categories"), any other "yours" and its budget, or "no budget".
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
    const subs = subCount(state, category.id);
    if (subs > 0) {
      return {
        id: category.id,
        name: category.data.name,
        meta: withSubs(budgets, category.id, subs),
      };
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

/** A deleted (archived) category of the list (board CategoriesDeleted). */
export interface DeletedRow {
  id: string;
  name: string;
  /** Name of its parent for a sub-category, else null. */
  parent: string | null;
  /** ID of the event that deleted it: its time is read from the log. */
  eventId: string;
  /** Expenses filed under it, its sub-categories included. */
  expenses: number;
}

/**
 * The deleted categories: each archived top-level category, and each archived sub-category whose
 * parent is not deleted too (a deleted parent hides its sub-categories with it, gap 103).
 */
export function deletedRows(state: State): DeletedRow[] {
  const counts = new Map<string, number>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const id = expense.data.category_id;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    const parent = state.categories[id]?.data.parent_id;
    if (parent !== undefined) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  return archivedCategories(state)
    .filter((category) => {
      const parent = category.data.parent_id;
      return parent === undefined || state.categories[parent]?.archived !== true;
    })
    .map((category) => {
      const parentId = category.data.parent_id;
      return {
        id: category.id,
        name: category.data.name,
        parent:
          parentId === undefined
            ? null
            : (state.categories[parentId]?.data.name ?? categoryById(parentId).label),
        eventId: category.lastEventId,
        expenses: counts.get(category.id) ?? 0,
      };
    });
}

/** "Eating out · deleted 28 May · on 3 expenses": parent and count only when there are some. */
export function deletedMeta(row: DeletedRow, day: string | null): string {
  const p = t.categories.pages;
  const parts = [
    ...(row.parent === null ? [] : [row.parent]),
    day === null ? p.deleted : p.deletedOn(day),
    ...(row.expenses > 0 ? [p.onExpenses(row.expenses)] : []),
  ];
  return parts.join(' · ');
}

/** How many parent chips the editor shows before More… (board CategoryEdit). */
const PARENT_CHIPS = 3;

/**
 * The parents the editor offers as chips (gap 101): the current one first, then the parents with
 * the most expenses, three in all. The rest are under More….
 */
export function parentChips(state: State, current: string, ownId: string | null): string[] {
  const choices = parentChoices(state, ownId).map((o) => o.id);
  const used = new Map<string, number>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const info = resolveCategory(state, expense.data.category_id);
    const top = (info.parent ?? info).categoryId;
    used.set(top, (used.get(top) ?? 0) + 1);
  }
  const uses = (id: string) => used.get(resolveCategory(state, id).categoryId) ?? 0;
  const ranked = choices
    .filter((id) => id !== current)
    .map((id, order) => ({ id, order, n: uses(id) }))
    .sort((a, b) => b.n - a.n || a.order - b.order)
    .map((r) => r.id);
  return [...(current === '' ? [] : [current]), ...ranked].slice(0, PARENT_CHIPS);
}
