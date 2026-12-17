import type { RecurringCreatedPayload } from '@balance/schema';
import { isCurrencyCode } from '../../../../src/money/currency';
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
  const violations: InvariantViolation[] = [];
  if (!isCurrencyCode(data.currency)) {
    violations.push({ invariant: 'I11', message: `unknown currency ${data.currency}` });
  }
  for (const terms of [data, ...(data.steps ?? [])]) {
    const members = terms.split === null ? [] : splitMemberIds(terms.split);
    requireMembers(state, [terms.payer_member_id, ...members], event);
    if (terms.preset_id !== null) requireEntity(state, 'preset', terms.preset_id, event);
    if (terms.split !== null) violations.push(...validateSplitInvariants(terms.split));
  }
  throwIfViolations(violations, event.id);
}

/** Applies recurring bill events. Changes other than delete are rejected on a deleted bill. */
export function applyRecurringEvent(
  state: ProjectionState,
  event: RecurringEvent,
): ProjectionState {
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
