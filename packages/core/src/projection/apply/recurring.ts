import type { Draft } from '../draft';
import type { RecurringCreatedPayload } from '@balance/schema';
import { isCurrencyCode } from '../../money/currency';
import { throwIfViolations, type InvariantViolation } from '../errors';
import { splitMemberIds, validateSplitInvariants } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, ProjectionState, RecurringRecord } from '../state';
import { current, rejectDeleted, requireEntity, requireMembers } from './common';

/** Recurring bill event types. */
export type RecurringEvent = AppliedEventOf<
  | 'recurring.created'
  | 'recurring.updated'
  | 'recurring.paused'
  | 'recurring.resumed'
  | 'recurring.deleted'
>;

function checkRecurring(
  state: ProjectionState,
  data: RecurringCreatedPayload,
  event: AppliedEvent,
): void {
  const members = data.split === null ? [] : splitMemberIds(data.split);
  requireMembers(state, [data.payer_member_id, ...members], event);
  if (data.preset_id !== null) requireEntity(state, 'preset', data.preset_id, event);
  const violations: InvariantViolation[] = [];
  if (!isCurrencyCode(data.currency)) {
    violations.push({ invariant: 'I11', message: `unknown currency ${data.currency}` });
  }
  if (data.split !== null) violations.push(...validateSplitInvariants(data.split));
  throwIfViolations(violations, event.id);
}

/** Applies recurring bill events. Changes other than delete are rejected on a deleted bill. */
export function applyRecurringEvent(state: Draft, event: RecurringEvent): void {
  if (event.type === 'recurring.created') {
    checkRecurring(state, event.payload, event);
    const record: RecurringRecord = {
      ...createdMeta(event),
      data: event.payload,
      paused: false,
      resumeFrom: null,
      deleted: false,
    };
    return putRecord(state, 'recurring', record, event.type);
  }
  const prev = current(state, 'recurring', event);
  const meta = touchedMeta(event);
  let record: RecurringRecord;
  switch (event.type) {
    case 'recurring.updated':
      rejectDeleted(prev.deleted, event);
      checkRecurring(state, event.payload, event);
      record = { ...prev, ...meta, data: event.payload };
      break;
    case 'recurring.paused':
      rejectDeleted(prev.deleted, event);
      record = { ...prev, ...meta, paused: true };
      break;
    case 'recurring.resumed':
      rejectDeleted(prev.deleted, event);
      record = { ...prev, ...meta, paused: false, resumeFrom: event.payload.resume_from };
      break;
    case 'recurring.deleted':
      record = { ...prev, ...meta, deleted: true };
      break;
  }
  return putRecord(state, 'recurring', record, event.type);
}
