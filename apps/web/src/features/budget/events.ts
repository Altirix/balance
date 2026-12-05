import { ClientEvent, type BudgetSetPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/**
 * `budget.set`: the full budget of one scope. `budgetId` comes from core `budgetIdFor`.
 * `baseVersion` is the version the member saw: 0 when the device knew no budget for the scope.
 */
export function buildBudgetSet(
  author: EventAuthor,
  budgetId: string,
  baseVersion: number,
  payload: BudgetSetPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, budgetId, baseVersion),
    type: 'budget.set',
    entity_type: 'budget',
    payload,
  });
}

/** `budget.cleared`: the scope has no budget until the next `budget.set`. */
export function buildBudgetCleared(
  author: EventAuthor,
  budgetId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, budgetId, baseVersion),
    type: 'budget.cleared',
    entity_type: 'budget',
    payload: {},
  });
}
