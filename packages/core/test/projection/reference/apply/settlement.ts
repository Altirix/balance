import type { SettlementCreatedPayload } from '@balance/schema';
import { isCurrencyCode } from '../../../../src/money/currency';
import { validateSettlementRate } from '../../../../src/projection/invariants';
import { CONFIRMED_RATE_SOURCE } from '../constants';
import { ProjectionError, throwIfViolations, type InvariantViolation } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, ProjectionState, SettlementRecord } from '../state';
import { baseCurrency, current, rejectDeleted, requireMembers } from './common';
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

/** Applies `settlement.rate_confirmed`: a current confirmation of a provisional rate (D13). */
function confirmRate(
  state: ProjectionState,
  prev: SettlementRecord,
  event: AppliedEventOf<'settlement.rate_confirmed'>,
): SettlementCreatedPayload {
  if (!confirmationApplies(prev, event)) return prev.data;
  checkConfirmationRateDate(event.payload.rate_date, prev.data.settled_date, event);
  const rest = { ...prev.data };
  delete rest.rate_date;
  const data: SettlementCreatedPayload = {
    ...rest,
    ...(event.payload.rate_date === undefined ? {} : { rate_date: event.payload.rate_date }),
    rate: event.payload.rate,
    rate_source: CONFIRMED_RATE_SOURCE,
    base_amount: event.payload.base_amount,
  };
  checkSettlement(state, data, event);
  return data;
}

/** Applies settlement events. An update to a deleted settlement is rejected. */
export function applySettlementEvent(
  state: ProjectionState,
  event: SettlementEvent,
): ProjectionState {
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
