import {
  categoryHistory,
  suggestCategory,
  type CategoryHistory,
  type ProjectionState,
} from '@balance/core';
import { categoryById } from '@balance/schema';

/** Category a new expense starts with, and goes back to with no suggestion. */
const START_CATEGORY_ID = categoryById('other').entityId;

type HistoryInput = Pick<ProjectionState, 'expenses' | 'categories'>;

/** The last index and what it was built from (projection records are never changed in place). */
let last: (HistoryInput & { history: CategoryHistory }) | null = null;

/** The suggestion's history index, rebuilt only when expenses or categories change. */
export function useCategoryHistory({ expenses, categories }: HistoryInput): CategoryHistory {
  if (last?.expenses !== expenses || last.categories !== categories) {
    last = { expenses, categories, history: categoryHistory({ expenses, categories }) };
  }
  return last.history;
}

/**
 * The categories of the latest expenses, newest first, each once, at most `count`. From the
 * suggestion's index, so it leaves out the same expenses (deleted, Other, not offered now).
 */
export function recentCategories(history: CategoryHistory, count: number): string[] {
  const uses = [...history.values()].flat();
  const key = (use: (typeof uses)[number]) => `${use.date} ${use.expenseId}`;
  uses.sort((a, b) => (key(a) < key(b) ? 1 : -1));
  return [...new Set(uses.map((use) => use.categoryId))].slice(0, count);
}

/** The part of a form that the category suggestion reads and sets (D41). */
export interface SuggestedCategoryFields {
  title: string;
  categoryId: string;
  /** Chosen by hand, or a saved expense. */
  categoryTouched: boolean;
}

/** Until chosen by hand, the category follows the description's suggestion, else the start one. */
export function followDescription<T extends SuggestedCategoryFields>(
  form: T,
  history: CategoryHistory,
): T {
  if (form.categoryTouched) return form;
  const categoryId = suggestCategory(history, form.title)?.categoryId ?? START_CATEGORY_ID;
  return categoryId === form.categoryId ? form : { ...form, categoryId };
}

/** The app chose the category shown: not by hand, and not the start category. */
export function isSuggestedCategory(form: SuggestedCategoryFields): boolean {
  return !form.categoryTouched && form.categoryId !== START_CATEGORY_ID;
}
