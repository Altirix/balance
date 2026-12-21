import { VERSION_BEFORE_CREATE } from '../constants';
import { ProjectionError } from '../errors';
import { findEntityType, getRecord } from '../records';
import type { AppliedEvent, ProjectionState } from '../state';
import { applyAttachmentEvent } from './attachment';
import {
  CREATE_EVENT_TYPES,
  closesOpenBatch,
  commitBatch,
  isBatchMemberEvent,
  rollbackBatch,
  stageBatchEvent,
} from './batch';
import { applyBudgetEvent } from './budget';
import { applyCategoryEvent } from './category';
import { applyCommentEvent } from './comment';
import { applyExpenseEvent } from './expense';
import { applyGroupEvent } from './group';
import { applyMemberEvent } from './member';
import { applyPresetEvent } from './preset';
import { applyRecurringEvent } from './recurring';
import { applyEntityRollback } from './rollback';
import { applySettlementEvent } from './settlement';

function checkGroup(state: ProjectionState, event: AppliedEvent): void {
  if (state.groupId !== null && event.group_id !== state.groupId) {
    throw new ProjectionError('WRONG_GROUP', `event of group ${event.group_id}`, event.id);
  }
  if (state.group === null && event.type !== 'group.created') {
    throw new ProjectionError('GROUP_NOT_CREATED', `${event.type} before group.created`, event.id);
  }
}

function checkEntity(state: ProjectionState, event: AppliedEvent): void {
  // The first `budget.set` of a scope creates the budget, so it is checked like a create.
  const firstBudgetSet = event.type === 'budget.set' && !(event.entity_id in state.budgets);
  if (CREATE_EVENT_TYPES.has(event.type) || closesOpenBatch(state, event) || firstBudgetSet) {
    const existing = findEntityType(state, event.entity_id);
    if (existing !== undefined) {
      throw new ProjectionError('ENTITY_EXISTS', `${existing} ${event.entity_id} exists`, event.id);
    }
    if (event.entity_version !== VERSION_BEFORE_CREATE + 1) {
      throw new ProjectionError('VERSION_MISMATCH', 'a create makes version 1', event.id);
    }
    return;
  }
  const record = getRecord(state, event.entity_type, event.entity_id);
  if (record === undefined) {
    throw new ProjectionError(
      'UNKNOWN_ENTITY',
      `${event.entity_type} ${event.entity_id} not found`,
      event.id,
    );
  }
  if (event.entity_version !== record.version + 1) {
    throw new ProjectionError(
      'VERSION_MISMATCH',
      `entity_version ${event.entity_version} after version ${record.version}`,
      event.id,
    );
  }
}

function dispatch(state: ProjectionState, event: AppliedEvent): ProjectionState {
  switch (event.type) {
    case 'group.created':
    case 'group.updated':
      return applyGroupEvent(state, event);
    case 'member.added':
    case 'member.updated':
    case 'member.period_changed':
    case 'member.archived':
    case 'member.restored':
      return applyMemberEvent(state, event);
    case 'expense.created':
    case 'expense.updated':
    case 'expense.rate_confirmed':
    case 'expense.deleted':
    case 'expense.restored':
    case 'expense.items_assigned':
      return applyExpenseEvent(state, event);
    case 'settlement.created':
    case 'settlement.updated':
    case 'settlement.rate_confirmed':
    case 'settlement.deleted':
    case 'settlement.restored':
      return applySettlementEvent(state, event);
    case 'preset.created':
    case 'preset.updated':
    case 'preset.deleted':
      return applyPresetEvent(state, event);
    case 'recurring.created':
    case 'recurring.updated':
    case 'recurring.paused':
    case 'recurring.resumed':
    case 'recurring.deleted':
      return applyRecurringEvent(state, event);
    case 'category.created':
    case 'category.updated':
    case 'category.archived':
      return applyCategoryEvent(state, event);
    case 'attachment.added':
    case 'attachment.removed':
      return applyAttachmentEvent(state, event);
    case 'budget.set':
    case 'budget.cleared':
      return applyBudgetEvent(state, event);
    case 'comment.added':
    case 'comment.removed':
      return applyCommentEvent(state, event);
    case 'import.committed':
      return commitBatch(state, event, applyDirect);
    case 'entity.rolled_back':
      return applyEntityRollback(state, event);
    case 'batch.rolled_back':
      return rollbackBatch(state, event);
  }
}

/** Applies one event that is not staged: entity and version checks, the change, the notice. */
function applyDirect(state: ProjectionState, event: AppliedEvent): ProjectionState {
  checkEntity(state, event);
  const next = dispatch(state, event);
  if (!event.conflict) return next;
  const notice = {
    eventId: event.id,
    seq: event.seq,
    entityType: event.entity_type,
    entityId: event.entity_id,
    version: event.entity_version,
  };
  return { ...next, conflicts: [...next.conflicts, notice] };
}

/** Applies one event without seq handling. Batch events are staged until their commit. */
export function applyResolved(state: ProjectionState, event: AppliedEvent): ProjectionState {
  checkGroup(state, event);
  if (isBatchMemberEvent(event)) return stageBatchEvent(state, event);
  return applyDirect(state, event);
}
