import { saveEvent } from '../../sync/outbox';
import { applyPending, itemsAssignedBodies } from '@balance/core';
import type { ItemAssignmentChange } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { getDeviceId } from '../../db/identity';
import { getDb, type BalanceDb } from '../../db/store';
import { eventOf } from '../../group/events';
import { loadState } from '../../group/local';
import { updateExpense } from '../expenses/data';
import {
  buildExpensePayload,
  draftFromExpense,
  evaluateExpense,
  type ExpenseContext,
  savedRate,
} from '../expenses/form';
import type { ItemsDraft } from '../expenses/split';
import { learnItemNames } from '../item-names';
import { contentOf, receiptItems, withPeopleOf } from './items';
import { effectiveRows, overReceiptLimit, readReceipt } from './model';

/**
 * `too_large`: over `MAX_RECEIPT_ASSIGNEE_ENTRIES` (M5 review, U1). `changed`: another device edited
 * the receipt first.
 */
export type AssignErrorCode = 'gone' | 'not_item' | 'rejected' | 'too_large' | 'changed';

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
 * Taps as `expense.items_assigned` events in the outbox. The expense is read again now, so the
 * base version is current and a deleted or changed expense stops the taps. Returns the event IDs.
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
    const event = eventOf(author, { ...body, id: expenseId, version: body.base_version });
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

/** A saved receipt, and the group it is in. */
export interface Receipt extends Who {
  expenseId: string;
  baseCurrency: string;
}

/**
 * The items as edited in Assign items, saved as one `expense.updated`; the amount follows them, as
 * in Edit expense. The people are those of the state now, so no other phone's tap is lost. `from`:
 * the contents the edit may replace. Null when it changes nothing.
 */
export async function saveReceiptItems(
  receipt: Receipt,
  items: ItemsDraft,
  from: readonly string[],
  db: BalanceDb = getDb(),
): Promise<{ version: number; content: string } | null> {
  const state = await loadState(receipt.groupId, db);
  const source = readReceipt(state, receipt.expenseId);
  if (source.kind !== 'ready') {
    throw new ReceiptAssignError('gone', 'The expense has no items to change');
  }
  const { data, version } = source.record;
  const before = contentOf(data);
  if (!from.includes(before)) {
    throw new ReceiptAssignError('changed', 'Another device changed the receipt');
  }
  const { currency } = data;
  const { baseCurrency } = receipt;
  const ctx: ExpenseContext = {
    currency,
    groupMemberIds: Object.keys(state.members),
    openReceipt: true,
    ...(currency === baseCurrency ? {} : { foreign: { baseCurrency, rate: savedRate(data) } }),
  };
  const saved = draftFromExpense(data, currency);
  const live = receiptItems(source.record, source.inputs);
  const split = { ...saved.split, items: withPeopleOf(items, live) };
  const total = evaluateExpense({ ...saved, split }, ctx).split.receiptTotal;
  const amount = total === null ? '' : amountToInputText(total, currency);
  const payload = buildExpensePayload({ ...saved, split, amount }, ctx, data);
  const content = contentOf(payload);
  if (content === before) return null;
  await updateExpense(receipt, receipt.expenseId, version, payload, db);
  await learnItemNames(receipt, items.lines, db);
  return { version: version + 1, content };
}
