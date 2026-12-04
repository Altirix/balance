import type { Draft } from '../draft';
import type { SettlementCreatedPayload } from '@balance/schema';
import { isCurrencyCode } from '../../money/currency';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations, type InvariantViolation } from '../errors';
import { validateSettlementRate } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, ProjectionState, SettlementRecord } from '../state';
import { baseCurrency, current, rejectDeleted, requireMembers } from './common';
import { withRateDate } from './expense';
import { checkConfirmationRateDate, confirmationApplies } from './rate';

/** Settlement event types. */
export type SettlementEvent = AppliedEventOf<
  | 'settlement.created'
  | 'settlement.updated'
  | 'settlement.rate_confirmed'
  | 'settlement.deleted'
  | 'settlement.restored'
>;

function checkSettlement(
  state: ProjectionState,
  data: SettlementCreatedPayload,
  event: AppliedEvent,
): void {
  requireMembers(state, [data.from_member_id, data.to_member_id], event);
  if (data.amount <= 0 || data.from_member_id === data.to_member_id) {
    throw new ProjectionError('INVARIANT_VIOLATION', 'I08 settlement amount or members', event.id);
  }
  const violations: InvariantViolation[] = [];
  if (!isCurrencyCode(data.currency)) {
    violations.push({ invariant: 'I11', message: `unknown currency ${data.currency}` });
  }
  const base = baseCurrency(state);
  if (base === data.currency && data.base_amount !== data.amount) {
    violations.push({ invariant: 'I12', message: 'base amount differs in base currency' });
  }
  if (base !== undefined) violations.push(...validateSettlementRate(data, base));
  throwIfViolations(violations, event.id);
}

/**
 * Applies `settlement.rate_confirmed` (D13): the same rule as `expense.rate_confirmed`, with the
 * settled date as the entity date.
 */
function confirmRate(
  state: ProjectionState,
  prev: SettlementRecord,
  event: AppliedEventOf<'settlement.rate_confirmed'>,
): SettlementCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  checkConfirmationRateDate(event.payload.rate_date, prev.data.settled_date, event);
  const data: SettlementCreatedPayload = {
    ...withRateDate(prev.data, event.payload.rate_date),
    rate: event.payload.rate,
    rate_source: CONFIRMED_RATE_SOURCE,
    base_amount: event.payload.base_amount,
  };
  checkSettlement(state, data, event);
  return data;
}

/**
 * Applies settlement events. An update to a deleted settlement is rejected. A rate confirmation
 * applies to a deleted settlement too, like `expense.rate_confirmed` (data model section 4).
 */
export function applySettlementEvent(state: Draft, event: SettlementEvent): void {
  if (event.type === 'settlement.created') {
    checkSettlement(state, event.payload, event);
    const record: SettlementRecord = { ...createdMeta(event), data: event.payload, deleted: false };
    return putRecord(state, 'settlement', record, event.type);
  }
  const prev = current(state, 'settlement', event);
  const meta = touchedMeta(event);
  let record: SettlementRecord;
  switch (event.type) {
    case 'settlement.updated':
      rejectDeleted(prev.deleted, event);
      checkSettlement(state, event.payload, event);
      record = { ...prev, ...meta, data: event.payload };
      break;
    case 'settlement.rate_confirmed':
      record = { ...prev, ...meta, data: confirmRate(state, prev, event) };
      break;
    case 'settlement.deleted':
      record = { ...prev, ...meta, deleted: true };
      break;
    case 'settlement.restored':
      record = { ...prev, ...meta, deleted: false };
      break;
  }
  return putRecord(state, 'settlement', record, event.type);
}
