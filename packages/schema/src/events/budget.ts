import { z } from 'zod';
import { CategoryId } from '../ids';
import { PositiveMinorAmount } from '../primitives';
import { EmptyPayload, eventBody } from './common';

/**
 * Full budget state (F15-A4). One budget applies to every calendar month. `category_id` null is
 * the budget of the whole group; otherwise the budget of one category, default or custom.
 * `amount` is in minor units of the group base currency. The scope never changes: a budget for
 * another scope is another entity (I22).
 */
export const BudgetSetPayload = z.strictObject({
  category_id: CategoryId.nullable(),
  amount: PositiveMinorAmount,
});
/** `budget.set` payload type. */
export type BudgetSetPayload = z.infer<typeof BudgetSetPayload>;

const entity = z.literal('budget');

/**
 * Event bodies for the budget entity. `budget.set` creates the budget or replaces its amount, so
 * two devices that set the same budget offline both apply and the later one wins (D07).
 * `budget.cleared` removes it until the next `budget.set`.
 */
export const budgetEventBodies = [
  eventBody('budget.set', entity, BudgetSetPayload),
  eventBody('budget.cleared', entity, EmptyPayload),
] as const;
