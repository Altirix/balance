import { isSeedCategory } from '@balance/schema';
import type { Draft } from '../draft';
import { ProjectionError } from '../errors';
import { createdMeta, getRecord, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, BudgetRecord, ProjectionState } from '../state';
import { current, requireEntity } from './common';

/** Budget event types. */
export type BudgetEvent = AppliedEventOf<'budget.set' | 'budget.cleared'>;

/**
 * Checks I22 for a `budget.set`: one budget entity for each scope (the group, or one category),
 * and the scope of a budget never changes. A category scope names a default category or a
 * custom category of the group (`UNKNOWN_REFERENCE` otherwise; an archived one is fine).
 */
function checkScope(
  state: ProjectionState,
  prev: BudgetRecord | undefined,
  event: AppliedEventOf<'budget.set'>,
): void {
  const scope = event.payload.category_id;
  if (prev !== undefined) {
    if (prev.data.category_id !== scope) {
      throw new ProjectionError(
        'INVARIANT_VIOLATION',
        'I22 the scope of a budget never changes',
        event.id,
        [{ invariant: 'I22', message: 'the scope of a budget never changes' }],
      );
    }
    return;
  }
  if (scope !== null && !isSeedCategory(scope)) requireEntity(state, 'category', scope, event);
  for (const other of Object.values(state.budgets)) {
    if (other.data.category_id === scope) {
      throw new ProjectionError(
        'INVARIANT_VIOLATION',
        `I22 budget ${other.id} has this scope`,
        event.id,
        [{ invariant: 'I22', message: `budget ${other.id} has this scope` }],
      );
    }
  }
}

/**
 * Applies budget events (F15-A4). `budget.set` creates the budget at version 1 or replaces the
 * amount of the existing one, and clears its tombstone: last writer wins (D07). `budget.cleared`
 * sets the tombstone.
 */
export function applyBudgetEvent(state: Draft, event: BudgetEvent): void {
  if (event.type === 'budget.set') {
    const prev = getRecord(state, 'budget', event.entity_id);
    checkScope(state, prev, event);
    const record: BudgetRecord =
      prev === undefined
        ? { ...createdMeta(event), data: event.payload, cleared: false }
        : { ...prev, ...touchedMeta(event), data: event.payload, cleared: false };
    return putRecord(state, 'budget', record, event.type);
  }
  const prev = current(state, 'budget', event);
  return putRecord(state, 'budget', { ...prev, ...touchedMeta(event), cleared: true }, event.type);
}
