import {
  MAX_ITEM_ASSIGNMENTS_PER_EVENT,
  type ExpenseCreatedPayload,
  type ExpenseItemsAssignedPayload,
  type ItemAssignmentChange,
  type ItemId,
  type MemberId,
  type Split,
} from '@balance/schema';
import { allocateBaseLines } from '../fx/lines';
import { itemShareOutcome, type ItemShareOutcome } from '../split/compute';
import type { ItemSplitInputs } from '../split/item';
import { ReceiptError } from './errors';

type ItemLine = ItemSplitInputs['items'][number];
type Assignee = ItemLine['assignees'][number];

/** Result of `applyItemAssignments`. */
export interface AppliedItemAssignments {
  /** The expense after the rows. Equal to the input (same object) when no row changed anything. */
  readonly data: ExpenseCreatedPayload;
  /** Rows that changed a line, in event order. */
  readonly applied: readonly ItemAssignmentChange[];
  /** Rows whose line does not exist (a stale tap after an edit), in event order. */
  readonly stale: readonly ItemAssignmentChange[];
  /**
   * The item split outcome that gave the new shares (`itemShareOutcome` of `data.split` at
   * `data.amount`), so the fold checks the result without a second breakdown (M5-13 U1). Null
   * when nothing changed.
   */
  readonly outcome: ItemShareOutcome | null;
}

type ItemSplit = Extract<Split, { method: 'item' }>;

/** The shares of an item-split expense and the outcome they come from. Throws SplitError. */
function deriveReceipt(
  data: Pick<ExpenseCreatedPayload, 'amount' | 'base_amount' | 'payers'>,
  split: ItemSplit,
): { shares: ExpenseCreatedPayload['shares']; outcome: ItemShareOutcome } {
  const memberIds = split.inputs.items.flatMap((i) => i.assignees.map((a) => a.member_id));
  const outcome = itemShareOutcome(data.amount, split.inputs, { memberIds });
  if (outcome.kind === 'invalid') throw outcome.error;
  if (outcome.kind === 'open') {
    const shares = data.payers.map((p) => ({
      member_id: p.member_id,
      amount: p.amount,
      base_amount: p.base_amount,
    }));
    return { shares, outcome };
  }
  const shares = allocateBaseLines(data.amount, data.base_amount, outcome.lines).map((l) => ({
    member_id: l.member_id as MemberId,
    amount: l.amount,
    base_amount: l.base_amount,
  }));
  return { shares, outcome };
}

/**
 * Sets one member weight on one line: weight 0 removes the member, any other weight changes the
 * weight in place or adds the member at the end. Returns null when nothing changes.
 */
function setWeight(line: ItemLine, memberId: string, weight: number): ItemLine | null {
  const index = line.assignees.findIndex((a) => a.member_id === memberId);
  if (weight === 0) {
    if (index < 0) return null;
    return { ...line, assignees: line.assignees.filter((_, i) => i !== index) };
  }
  if (index >= 0) {
    if ((line.assignees[index] as Assignee).weight === weight) return null;
    const assignees = line.assignees.map((a, i) => (i === index ? { ...a, weight } : a));
    return { ...line, assignees };
  }
  const added: Assignee = { member_id: memberId as MemberId, weight };
  return { ...line, assignees: [...line.assignees, added] };
}

/**
 * The shares of an item-split expense after its inputs changed (M5-05). Open receipt (I21): the
 * payer lines. Otherwise `computeShares`, with base amounts from `allocateBaseLines` over the
 * stored base amount, so the receipt converts once for the total (04 section 4.3). Throws
 * SplitError when the split cannot give shares (the fold turns this into a rejection), also
 * RECEIPT_TOO_LARGE over `MAX_RECEIPT_ASSIGNEE_ENTRIES` (M5-13 U1). One breakdown in all.
 */
export function deriveReceiptShares(
  data: Pick<ExpenseCreatedPayload, 'amount' | 'base_amount' | 'payers'>,
  split: ItemSplit,
): ExpenseCreatedPayload['shares'] {
  return deriveReceipt(data, split).shares;
}

/**
 * Applies the rows of one `expense.items_assigned` to an expense (M5-05). This is the fold rule:
 * - The expense must use the item split; otherwise every row is stale and nothing changes.
 * - Rows apply in order. Each sets the weight of one member on the line with that `item_id`
 *   (0 removes). A row for a line that does not exist is stale and changes nothing.
 * - Display rows (`items`) with the same ID get the new member list.
 * - Shares are derived again (`deriveReceiptShares`): never taken from the client. Amount, payers,
 *   rate, and base amount never change, so the receipt total stays exact.
 * Member checks (I06) are the caller's. Throws SplitError when the new split cannot give shares.
 */
export function applyItemAssignments(
  data: ExpenseCreatedPayload,
  assignments: readonly ItemAssignmentChange[],
): AppliedItemAssignments {
  if (data.split.method !== 'item') {
    return { data, applied: [], stale: [...assignments], outcome: null };
  }
  const lines = [...data.split.inputs.items];
  const indexById = new Map<string, number>(lines.map((l, i) => [l.item_id, i]));
  const applied: ItemAssignmentChange[] = [];
  const stale: ItemAssignmentChange[] = [];
  for (const row of assignments) {
    const index = indexById.get(row.item_id);
    if (index === undefined) {
      stale.push(row);
      continue;
    }
    const next = setWeight(lines[index] as ItemLine, row.member_id, row.weight);
    if (next === null) continue;
    lines[index] = next;
    applied.push(row);
  }
  if (applied.length === 0) return { data, applied, stale, outcome: null };
  const split = { method: 'item' as const, inputs: { ...data.split.inputs, items: lines } };
  const changed = new Set(applied.map((r) => r.item_id));
  const byId = new Map<string, ItemLine>(lines.map((l) => [l.item_id, l]));
  const items = data.items.map((row) => {
    const line = byId.get(row.id);
    if (row.kind !== 'item' || line === undefined || !changed.has(row.id)) return row;
    return { ...row, assignee_ids: line.assignees.map((a) => a.member_id) };
  });
  const { shares, outcome } = deriveReceipt(data, split);
  return { data: { ...data, split, shares, items }, applied, stale, outcome };
}

/** Body of an `expense.items_assigned` to send. The caller adds the envelope (ID, author). */
export interface ItemsAssignedBody {
  readonly type: 'expense.items_assigned';
  readonly entity_type: 'expense';
  readonly entity_id: string;
  /** Current version of the expense. The event never raises a conflict: rows merge per item. */
  readonly base_version: number;
  readonly payload: ExpenseItemsAssignedPayload;
}

/**
 * Event bodies for assignment rows (M5-05). A later row for the same item and member replaces an
 * earlier one. Rows are cut into events of at most `MAX_ITEM_ASSIGNMENTS_PER_EVENT`. No rows give
 * no events.
 */
export function itemsAssignedBodies(
  expense: { readonly id: string; readonly version: number },
  rows: readonly ItemAssignmentChange[],
): ItemsAssignedBody[] {
  const unique = new Map<string, ItemAssignmentChange>();
  for (const row of rows) {
    const key = `${row.item_id}/${row.member_id}`;
    unique.delete(key);
    unique.set(key, row);
  }
  const all = [...unique.values()];
  const out: ItemsAssignedBody[] = [];
  for (let i = 0; i < all.length; i += MAX_ITEM_ASSIGNMENTS_PER_EVENT) {
    out.push({
      type: 'expense.items_assigned',
      entity_type: 'expense',
      entity_id: expense.id,
      base_version: expense.version,
      payload: { assignments: all.slice(i, i + MAX_ITEM_ASSIGNMENTS_PER_EVENT) },
    });
  }
  return out;
}

function lineOf(inputs: ItemSplitInputs, itemId: string): ItemLine {
  const line = inputs.items.find((l) => l.item_id === itemId);
  if (line === undefined) throw new ReceiptError('RECEIPT_ITEM_UNKNOWN', `no line ${itemId}`);
  return line;
}

/**
 * The row for one tap on the assign screen: removes the member from the line when they are on
 * it, else adds them with `weight` (default 1). Throws `RECEIPT_ITEM_UNKNOWN`.
 */
export function toggleItemMember(
  inputs: ItemSplitInputs,
  itemId: ItemId,
  memberId: MemberId,
  weight = 1,
): ItemAssignmentChange {
  const on = lineOf(inputs, itemId).assignees.some((a) => a.member_id === memberId);
  return { item_id: itemId, member_id: memberId, weight: on ? 0 : weight };
}

/**
 * Rows that make the members of one line exactly `memberIds`, each with weight 1 (members already
 * on the line keep their weight). Throws `RECEIPT_ITEM_UNKNOWN`.
 */
export function setItemMembers(
  inputs: ItemSplitInputs,
  itemId: ItemId,
  memberIds: readonly MemberId[],
): ItemAssignmentChange[] {
  const line = lineOf(inputs, itemId);
  const wanted = new Set<string>(memberIds);
  const current = new Set<string>(line.assignees.map((a) => a.member_id));
  const rows: ItemAssignmentChange[] = [];
  for (const a of line.assignees) {
    if (!wanted.has(a.member_id)) rows.push({ item_id: itemId, member_id: a.member_id, weight: 0 });
  }
  for (const id of wanted) {
    if (!current.has(id)) rows.push({ item_id: itemId, member_id: id as MemberId, weight: 1 });
  }
  return rows;
}

/**
 * The documented action for unassigned lines (04 section 3.2): split each line with no member
 * equally among `memberIds` (usually all participants). Returns no rows when every line has a
 * member. Each line gets each member with weight 1.
 */
export function splitUnassignedAmong(
  inputs: ItemSplitInputs,
  memberIds: readonly MemberId[],
): ItemAssignmentChange[] {
  const ids = [...new Set(memberIds)];
  return inputs.items
    .filter((l) => l.assignees.length === 0 || l.assignees.every((a) => a.weight === 0))
    .flatMap((l) => ids.map((member_id) => ({ item_id: l.item_id, member_id, weight: 1 })));
}
