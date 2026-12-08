import { useMemo } from 'react';
import {
  categoryHistory,
  suggestCategory,
  type CategoryHistory,
  type ProjectionState,
} from '@balance/core';
import { categoryById } from '@balance/schema';

/** Category that a new expense starts with, and the one a form goes back to with no suggestion. */
const START_CATEGORY_ID = categoryById('other').entityId;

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

/** The group's history index for the suggestion, built again only when expenses or categories change. */
export function useCategoryHistory(
  state: Pick<ProjectionState, 'expenses' | 'categories'>,
): CategoryHistory {
  const { expenses, categories } = state;
  return useMemo(() => categoryHistory({ expenses, categories }), [expenses, categories]);
}
