import { isSeedCategory } from '@balance/schema';
import { ProjectionError } from '../errors';
import { createdMeta, getRecord, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, BudgetRecord, ProjectionState } from '../state';
import { current, requireEntity } from './common';

/** Budget event types. */
export type BudgetEvent = AppliedEventOf<'budget.set' | 'budget.cleared'>;

function scopeError(message: string, eventId: string): ProjectionError {
  return new ProjectionError('INVARIANT_VIOLATION', `I22 ${message}`, eventId, [
    { invariant: 'I22', message },
  ]);
}

/** Applies budget events: `budget.set` creates or replaces, `budget.cleared` sets the tombstone. */
export function applyBudgetEvent(state: ProjectionState, event: BudgetEvent): ProjectionState {
  if (event.type === 'budget.cleared') {
    const prev = current(state, 'budget', event);
    return putRecord(
      state,
      'budget',
      { ...prev, ...touchedMeta(event), cleared: true },
      event.type,
    );
  }
  const scope = event.payload.category_id;
  const prev = getRecord(state, 'budget', event.entity_id);
  if (prev !== undefined) {
    if (prev.data.category_id !== scope) {
      throw scopeError('the scope of a budget never changes', event.id);
    }
    const record: BudgetRecord = {
      ...prev,
      ...touchedMeta(event),
      data: event.payload,
      cleared: false,
    };
    return putRecord(state, 'budget', record, event.type);
  }
  if (scope !== null && !isSeedCategory(scope)) requireEntity(state, 'category', scope, event);
  const same = Object.values(state.budgets).find((b) => b.data.category_id === scope);
  if (same !== undefined) throw scopeError(`budget ${same.id} has this scope`, event.id);
  const record: BudgetRecord = { ...createdMeta(event), data: event.payload, cleared: false };
  return putRecord(state, 'budget', record, event.type);
}
