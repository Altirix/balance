import {
  categoryHistory,
  suggestCategory,
  type CategoryHistory,
  type ProjectionState,
} from '@balance/core';
import { categoryById } from '@balance/schema';

/** Category that a new expense starts with, and the one a form goes back to with no suggestion. */
const START_CATEGORY_ID = categoryById('other').entityId;

type HistoryInput = Pick<ProjectionState, 'expenses' | 'categories'>;

/** The last index built, with what it was built from: the projection's records are never changed. */
let last: (HistoryInput & { history: CategoryHistory }) | null = null;

/**
 * The group's history index for the suggestion, built again only when expenses or categories
 * change. Safe to call while rendering: it keeps the last index, so typing does not rebuild it.
 */
export function useCategoryHistory({ expenses, categories }: HistoryInput): CategoryHistory {
  if (last?.expenses !== expenses || last.categories !== categories) {
    last = { expenses, categories, history: categoryHistory({ expenses, categories }) };
  }
  return last.history;
}

/**
 * The categories of the group's latest expenses, newest first, each once, at most `count`. It
 * reads the suggestion's history index, so it leaves out the same expenses: deleted ones, ones
 * under Other, and ones whose category a picker would not offer now.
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
  /** True once the person chose a category by hand, or for a saved expense. */
  categoryTouched: boolean;
}

/**
 * While the category is not chosen by hand, it follows the description: the suggestion, or the
 * start category when there is none. A form with a category chosen by hand is returned as it is.
 */
export function followDescription<T extends SuggestedCategoryFields>(
  form: T,
  history: CategoryHistory,
): T {
  if (form.categoryTouched) return form;
  const categoryId = suggestCategory(history, form.title)?.categoryId ?? START_CATEGORY_ID;
  return categoryId === form.categoryId ? form : { ...form, categoryId };
}

/** True when the app chose the category shown: not by hand, and not the start category. */
export function isSuggestedCategory(form: SuggestedCategoryFields): boolean {
  return !form.categoryTouched && form.categoryId !== START_CATEGORY_ID;
}
