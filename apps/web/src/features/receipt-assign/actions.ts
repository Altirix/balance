import { applyPending, itemsAssignedBodies } from '@balance/core';
import { ClientEvent, type ItemAssignmentChange } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/schema';
import { buildEnvelope } from '../../group/envelope';
import { loadState } from '../../group/local';
import { saveEvent } from '../expenses/save';
import { effectiveRows, overReceiptLimit, readReceipt } from './model';

/**
 * Why a tap was not saved. `too_large`: the taps would put more than
 * `MAX_RECEIPT_ASSIGNEE_ENTRIES` member entries on the receipt (M5 review, U1).
 */
export type AssignErrorCode = 'gone' | 'not_item' | 'rejected' | 'too_large';

export class ReceiptAssignError extends Error {
  constructor(
    readonly code: AssignErrorCode,
    message: string,
  ) {
    super(message);
  }
}

interface Who {
  groupId: string;
  memberId: string;
}

/**
 * Queue taps of one receipt: rows become `expense.items_assigned` events in the outbox (no
 * more than the row limit in one event). The expense is read again at this moment, so the base
 * version is the current one, rows that change nothing are dropped, and a deleted or changed
 * expense stops the taps. Returns the IDs of the queued events (none when nothing changed).
 */
export async function saveAssignments(
  who: Who,
  expenseId: string,
  rows: readonly ItemAssignmentChange[],
  db: BalanceDb = getDb(),
): Promise<string[]> {
  const [state, deviceId] = await Promise.all([loadState(who.groupId, db), getDeviceId(db)]);
  const source = readReceipt(state, expenseId);
  if (source.kind === 'missing' || source.kind === 'deleted') {
    throw new ReceiptAssignError('gone', 'The expense is deleted or unknown');
  }
  if (source.kind === 'not_item') {
    throw new ReceiptAssignError('not_item', 'The expense does not use the item split');
  }
  const wanted = effectiveRows(source.inputs, rows);
  if (wanted.length === 0) return [];
  if (overReceiptLimit(source.inputs, wanted)) {
    throw new ReceiptAssignError('too_large', 'The receipt would hold too many member entries');
  }
  const bodies = itemsAssignedBodies({ id: expenseId, version: source.record.version }, wanted);
  const author = { groupId: who.groupId, deviceId, authorMemberId: who.memberId };
  const ids: string[] = [];
  let current = state;
  for (const body of bodies) {
    const event = ClientEvent.parse({
      ...buildEnvelope(author, expenseId, body.base_version),
      type: body.type,
      entity_type: body.entity_type,
      payload: body.payload,
    });
    const result = applyPending(current, [event]);
    if (result.failed.length > 0) {
      throw new ReceiptAssignError('rejected', 'The taps do not fit the group state');
    }
    current = result.state;
    await saveEvent(event, db);
    ids.push(event.id);
  }
  return ids;
}
