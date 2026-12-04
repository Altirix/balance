import type { Draft } from '../draft';
import type { SettlementCreatedPayload } from '@balance/schema';
import { isCurrencyCode } from '../../money/currency';
import { ProjectionError, throwIfViolations, type InvariantViolation } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEvent, AppliedEventOf, ProjectionState, SettlementRecord } from '../state';
import { baseCurrency, current, rejectDeleted, requireMembers } from './common';

/** Settlement event types. */
export type SettlementEvent = AppliedEventOf<
  'settlement.created' | 'settlement.updated' | 'settlement.deleted' | 'settlement.restored'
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
  if (baseCurrency(state) === data.currency && data.base_amount !== data.amount) {
    violations.push({ invariant: 'I12', message: 'base amount differs in base currency' });
  }
  throwIfViolations(violations, event.id);
}

/** Applies settlement events. An update to a deleted settlement is rejected. */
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
    case 'settlement.deleted':
      record = { ...prev, ...meta, deleted: true };
      break;
    case 'settlement.restored':
      record = { ...prev, ...meta, deleted: false };
      break;
  }
  return putRecord(state, 'settlement', record, event.type);
}
