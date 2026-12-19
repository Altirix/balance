import { budgetIdFor, type BudgetLine, type BudgetRecord } from '@balance/core';
import { CategoryId, ClientEvent } from '@balance/schema';
import { buildEnvelope } from '../../group/envelope';
import { queueEvent, type Who } from '../../group/queue';
import { t } from '../../i18n';

/** Build a budget event for `who` on this device; the projection checks it before queueing. */
function budgetEvent(
  who: Who,
  deviceId: string,
  budgetId: string,
  baseVersion: number,
  change: Pick<ClientEvent, 'type' | 'payload'>,
): ClientEvent {
  const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
  return ClientEvent.parse({
    ...buildEnvelope(author, budgetId, baseVersion),
    entity_type: 'budget',
    ...change,
  });
}

/**
 * Set the monthly budget of the group (`categoryId` null) or of one category: `budget.set`.
 * The amount is in minor units of the group currency. Works offline like other edits.
 */
export async function setBudget(
  who: Who,
  categoryId: string | null,
  amount: number,
): Promise<void> {
  const category_id = categoryId === null ? null : CategoryId.parse(categoryId);
  await queueEvent(who, (deviceId, state) => {
    const id = budgetIdFor(state, category_id);
    return budgetEvent(who, deviceId, id, state.budgets[id]?.version ?? 0, {
      type: 'budget.set',
      payload: { category_id, amount },
    });
  });
}

/** Remove a budget: `budget.cleared`. Rollback in the activity log can bring it back. */
async function clearBudget(who: Who, budget: BudgetRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    budgetEvent(who, deviceId, budget.id, budget.version, { type: 'budget.cleared', payload: {} }),
  );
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
    remove: record === null ? null : () => clearBudget(who, record),
  };
}

/** Name of a budget line: the group word, a category, or a sub-category with its parent (D37). */
export function budgetLineName(line: BudgetLine): string {
  if (line.categoryId === null) return t.common.wholeGroup;
  return line.parentName === '' ? line.name : t.categories.path(line.parentName, line.name);
}
