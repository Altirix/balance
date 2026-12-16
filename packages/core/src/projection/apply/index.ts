import { VERSION_BEFORE_CREATE } from '../constants';
import { ProjectionError } from '../errors';
import { findEntityType, getRecord } from '../records';
import type { Draft } from '../draft';
import type { AppliedEvent, ProjectionState } from '../state';
import { applyAttachmentEvent } from './attachment';
import {
  checkBatchCommit,
  CREATE_EVENT_TYPES,
  closesOpenBatch,
  commitBatch,
  isBatchMemberEvent,
  rollbackBatch,
  stageBatchEvent,
} from './batch';
import { applyBudgetEvent } from './budget';
import { applyCategoryEvent } from './category';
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

/**
 * True for an event that creates its entity without a create type: a `budget.set` on a budget
 * that does not exist yet. Its entity ID follows from the scope, so two devices may both send the
 * first one; the later one then applies as an update (D07).
 */
function createsWithoutCreateType(state: ProjectionState, event: AppliedEvent): boolean {
  return event.type === 'budget.set' && state.budgets[event.entity_id] === undefined;
}

function checkEntity(state: ProjectionState, event: AppliedEvent): void {
  // A rollback of an open batch makes the batch record, so it is checked like a create.
  if (
    CREATE_EVENT_TYPES.has(event.type) ||
    closesOpenBatch(state, event) ||
    createsWithoutCreateType(state, event)
  ) {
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

function dispatch(state: Draft, event: AppliedEvent): void {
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
    case 'import.committed':
      return commitBatch(state, event, applyDirect);
    case 'entity.rolled_back':
      return applyEntityRollback(state, event);
    case 'batch.rolled_back':
      return rollbackBatch(state, event);
  }
}

/** Applies one event that is not staged: entity and version checks, the change, the notice. */
export function applyDirect(state: Draft, event: AppliedEvent): void {
  checkEntity(state, event);
  dispatch(state, event);
  if (!event.conflict) return;
  state.addConflict({
    eventId: event.id,
    seq: event.seq,
    entityType: event.entity_type,
    entityId: event.entity_id,
    version: event.entity_version,
  });
}

/**
 * Every check of an `import.committed` that comes before its work, in the order of
 * `applyResolved`: the group, the entity (a used batch ID gives `ENTITY_EXISTS`), then the batch
 * ID, the count, and the sender (`checkBatchCommit`). Throws the same error that the apply would
 * throw first. When it passes, the apply can only fail on a staged event. The server runs it
 * before it charges the work of a commit (M4 security review, T1).
 */
export function checkCommitBeforeWork(state: ProjectionState, event: AppliedEvent): void {
  checkGroup(state, event);
  checkEntity(state, event);
  if (event.type === 'import.committed') checkBatchCommit(state, event);
}

/**
 * Applies one event to a draft without seq handling. Batch events are staged until their
 * commit. On a throw the draft may hold part of the event: discard it or roll it back.
 */
export function applyResolved(state: Draft, event: AppliedEvent): void {
  checkGroup(state, event);
  if (isBatchMemberEvent(event)) {
    stageBatchEvent(state, event);
    return;
  }
  applyDirect(state, event);
}
