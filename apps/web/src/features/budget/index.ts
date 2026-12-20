import { budgetIdFor, type BudgetLine, type BudgetRecord } from '@balance/core';
import { CategoryId } from '@balance/schema';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { queueChange } from '../entity-change';

/** The monthly budget of the group (`categoryId` null) or of one category, in minor units. */
export async function setBudget(
  who: Who,
  categoryId: string | null,
  amount: number,
): Promise<void> {
  const category_id = categoryId === null ? null : CategoryId.parse(categoryId);
  await queueChange(who, (state) => {
    const id = budgetIdFor(state, category_id);
    const version = state.budgets[id]?.version ?? 0;
    return {
      entity_type: 'budget',
      type: 'budget.set',
      id,
      version,
      payload: { category_id, amount },
    };
  });
}

/** What the budget sheet changes: a stored budget, or the one a new category will get. */
export interface BudgetTarget {
  /** The monthly amount now, or null for none. */
  amount: number | null;
  save: (amount: number) => Promise<void>;
  /** Null when there is nothing to remove. */
  remove: (() => Promise<void>) | null;
}

/** The stored budget of a category, or of the group when `categoryId` is null. */
export function storedBudget(
  who: Who,
  categoryId: string | null,
  record: BudgetRecord | null,
): BudgetTarget {
  return {
    amount: record === null ? null : record.data.amount,
    save: (amount) => setBudget(who, categoryId, amount),
    remove:
      record === null
        ? null
        : () =>
            queueChange(who, {
              entity_type: 'budget',
              type: 'budget.cleared',
              id: record.id,
              version: record.version,
              payload: {},
            }),
  };
}

/** The group word, a category, or a sub-category with its parent (D37). */
export function budgetLineName(line: BudgetLine): string {
  if (line.categoryId === null) return t.common.wholeGroup;
  return line.parentName === '' ? line.name : t.categories.path(line.parentName, line.name);
}
