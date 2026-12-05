import { budgetIdFor, type BudgetRecord } from '@balance/core';
import { CategoryId } from '@balance/schema';
import { queueEvent, type Who } from '../../group/queue';
import { buildBudgetCleared, buildBudgetSet } from './events';

function author(who: Who, deviceId: string) {
  return { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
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
  const payload = {
    category_id: categoryId === null ? null : CategoryId.parse(categoryId),
    amount,
  };
  await queueEvent(who, (deviceId, state) => {
    const id = budgetIdFor(state, payload.category_id);
    return buildBudgetSet(author(who, deviceId), id, state.budgets[id]?.version ?? 0, payload);
  });
}

/** Remove a budget: `budget.cleared`. Rollback in the activity log can bring it back. */
export async function clearBudget(who: Who, budget: BudgetRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildBudgetCleared(author(who, deviceId), budget.id, budget.version),
  );
}
