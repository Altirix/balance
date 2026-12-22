import {
  budgetReport,
  resolveCategory,
  summarize,
  type BudgetLine,
  type CountedState,
  type ProjectionState,
  type Summary,
} from '@balance/core';
import { DEFAULT_CATEGORIES } from '@balance/schema';
import { storedBudget, type BudgetTarget } from '../budget';
import { formatAmount } from '../../components/money';
import { rangeFor } from '../summary/dates';
import { t } from '../../i18n';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/store';
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import { prepareRestoreOther, submitRollback } from '../activity/rollback';
import {
  archivedCategories,
  categoryName,
  isHiddenCategory,
  liveCategories,
  subcategoryCount,
  type Who,
} from '.';

// The model of the category pages (gap 97). Budgets are monthly (user, 13 Dec).

type State = ProjectionState;

/** This month's spending and budgets, read once for a page. */
export interface MonthBudgets {
  currency: string;
  /** Each top-level category with its sub-categories rolled in. */
  month: Summary;
  group: BudgetLine | null;
  byCategory: ReadonlyMap<string, BudgetLine>;
}

/** The stored budget of a category, or of the group when `categoryId` is null. */
export function budgetTargetOf(
  who: Who,
  state: State,
  budgets: MonthBudgets,
  categoryId: string | null,
): BudgetTarget {
  const line = categoryId === null ? budgets.group : budgets.byCategory.get(categoryId);
  const record = line == null ? null : (state.budgets[line.budgetId] ?? null);
  return storedBudget(who, categoryId, record);
}

export function monthBudgets(state: CountedState, today: string): MonthBudgets {
  const month = summarize(state, rangeFor('thisMonth', today));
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

/** This month's spending in a category; a top-level one includes its sub-categories. */
export function spentThisMonth(state: State, budgets: MonthBudgets, id: string): number {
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
  id: string;
  name: string;
  meta: string | null;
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

/** The built-in top-level categories, in their order (board Categories). */
export function builtInRows(state: State, budgets: MonthBudgets): CategoryListRow[] {
  return DEFAULT_CATEGORIES.map(({ entityId: id, label }) => {
    const subs = subcategoryCount(state, id);
    const line = budgets.byCategory.get(id);
    const meta =
      subs > 0
        ? withSubs(budgets, id, subs)
        : line === undefined
          ? null
          : budgetUsed(line, budgets.currency);
    return { id, name: label, meta };
  });
}

/**
 * The group's own categories, by name: a sub-category says where it is ("in Entertainment"), a
 * top-level one counts its sub-categories, any other says "yours" and its budget.
 */
export function ownRows(state: State, budgets: MonthBudgets): CategoryListRow[] {
  const p = t.categories.pages;
  // A sub-category of an archived parent is listed under Archived instead (D37).
  const shown = liveCategories(state).filter((category) => !isHiddenCategory(state, category.id));
  const metaOf = ({ id, data }: (typeof shown)[number]): string => {
    if (data.parent_id !== undefined) return p.inParent(categoryName(state, data.parent_id));
    const subs = subcategoryCount(state, id);
    if (subs > 0) return withSubs(budgets, id, subs);
    const line = budgets.byCategory.get(id);
    return p.join(p.yours, line === undefined ? p.noBudget : budgetUsed(line, budgets.currency));
  };
  return shown.map((category) => ({
    id: category.id,
    name: category.data.name,
    meta: metaOf(category),
  }));
}

/** The Whole group row: "€800 a month · €652.07 used", or "No budget". */
export function groupRowMeta(budgets: MonthBudgets): string {
  return budgets.group === null
    ? t.categories.pages.noBudgetYet
    : budgetUsed(budgets.group, budgets.currency);
}

/** A deleted (archived) category (board CategoriesDeleted). */
export interface DeletedRow {
  id: string;
  name: string;
  /** Its parent's name for a sub-category. */
  parent: string | null;
  /** The event that deleted it, for its day. */
  eventId: string;
  /** Expenses filed under it, its sub-categories included. */
  expenses: number;
}

/** Archived categories, less sub-categories of an archived parent: it hides them (gap 103). */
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
    .map(({ id, data, lastEventId }) => ({
      id,
      name: data.name,
      parent: data.parent_id === undefined ? null : categoryName(state, data.parent_id),
      eventId: lastEventId,
      expenses: counts.get(id) ?? 0,
    }));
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

const NO_DAYS: ReadonlyMap<string, string> = new Map();

/** The day each delete happened, from the log or the outbox, in the group time zone. */
export function useDeletedDays(
  rows: readonly DeletedRow[],
  timeZone: string,
): ReadonlyMap<string, string> {
  const ids = rows.map((r) => r.eventId);
  return useLiveQuery(
    async () => {
      const db = getDb();
      const [stored, queued] = await Promise.all([db.events.bulkGet(ids), db.outbox.bulkGet(ids)]);
      const isoDays = new Map<string, string>();
      ids.forEach((id, i) => {
        const at = stored[i]?.server_ts ?? queued[i]?.event.client_ts;
        if (at !== undefined) isoDays.set(id, dateInZone(timeZone, new Date(at)));
      });
      const day = shortDatesFor([...isoDays.values()], dateInZone(timeZone));
      return new Map([...isoDays].map(([id, iso]) => [id, day(iso)]));
    },
    [ids.join(','), timeZone],
    NO_DAYS,
  );
}

/** Restore a deleted category: undo its delete, as the activity log would. */
export async function restoreDeleted(
  who: Who,
  state: ProjectionState,
  row: DeletedRow,
  timeZone: string,
): Promise<void> {
  const prepared = prepareRestoreOther(state, row.id, timeZone);
  if (prepared === null) throw new Error('nothing to restore');
  await submitRollback(who, prepared);
}
