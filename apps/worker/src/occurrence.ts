import {
  buildOccurrenceExpense,
  occurrenceEventId,
  recentRunAmounts,
  occurrenceExpenseId,
  RecurrenceError,
  type LockedRate,
  type ProjectionState,
  type RecurringRecord,
} from '@balance/core';
import { ClientEvent, SYSTEM_DEVICE_ID } from '@balance/schema';
import { occurrenceRoster } from './roster';

/** Payload schema version of the events the worker writes. */
const WORKER_SCHEMA_VERSION = 1;

/**
 * `client_ts` of a posted run: midnight UTC of the run date, the same instant as the time part
 * of its event ID. It does not depend on the clock, so a retry of the same run makes the same
 * event and the same payload hash: an unchanged retry is `duplicate`, and only an edited bill
 * gives a different hash (I03). The server sets `server_ts`, which shows when it was posted.
 */
function occurrenceClientTs(occurrenceDate: string): string {
  return `${occurrenceDate}T00:00:00.000Z`;
}

/**
 * The `expense.created` event for one run of a bill (D18, D29): author `system`, device
 * `system`, ID and entity ID derived from group, bill and run date. The payload comes from core
 * `buildOccurrenceExpense` with the roster of the run date. A bill in another currency than the
 * group base currency needs `rate`, the final provider rate of the run date and its published
 * date (`lockRunRate`), stored as `rate`, `rate_source`, and `rate_date`.
 * Throws `RecurrenceError`; a payload that the client schema refuses is `EXPENSE_INVALID`.
 */
export function occurrenceEvent(
  state: ProjectionState,
  groupId: string,
  bill: RecurringRecord,
  occurrenceDate: string,
  rate: Pick<LockedRate, 'rate' | 'source' | 'rateDate'> | null = null,
): ClientEvent {
  const group = state.group;
  if (group === null) {
    throw new RecurrenceError('EXPENSE_INVALID', 'the group has no group.created event');
  }
  const presetId = bill.data.preset_id;
  const preset = presetId === null ? null : (state.presets[presetId]?.data.split ?? null);
  const { payload } = buildOccurrenceExpense({
    billId: bill.id,
    bill: bill.data,
    occurrenceDate,
    baseCurrency: group.data.base_currency,
    preset,
    roster: occurrenceRoster(state, bill.data, occurrenceDate),
    rate,
    recentAmounts:
      bill.data.varies === true ? recentRunAmounts(state, bill.id, occurrenceDate) : [],
  });
  const parsed = ClientEvent.safeParse({
    id: occurrenceEventId(groupId, bill.id, occurrenceDate),
    group_id: groupId,
    type: 'expense.created',
    entity_type: 'expense',
    entity_id: occurrenceExpenseId(groupId, bill.id, occurrenceDate),
    base_version: 0,
    author_kind: 'system',
    author_member_id: null,
    device_id: SYSTEM_DEVICE_ID,
    batch_id: null,
    client_ts: occurrenceClientTs(occurrenceDate),
    schema_version: WORKER_SCHEMA_VERSION,
    payload,
  });
  if (!parsed.success) {
    throw new RecurrenceError('EXPENSE_INVALID', 'the event does not match the client schema');
  }
  return parsed.data;
}
