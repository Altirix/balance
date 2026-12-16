import type { ExpenseCreatedPayload, ItemId, MemberId } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import {
  itemSplitPreview,
  type ItemAmounts,
  type ItemAssignmentIssue,
  type ItemMemberBreakdown,
  type ItemSplitInputs,
} from '../split/item';
import type { SplitErrorCode } from '../split/errors';

/** One line that still needs a member, for the assign screen. */
export interface UnassignedReceiptLine {
  readonly item_id: ItemId;
  readonly price: number;
  /** Position of the line on the receipt, from 0. */
  readonly index: number;
}

/** What the assign screen shows (05 User flows g, elements 4 to 7). */
export interface ReceiptAssignView {
  /**
   * One row for each member in `memberIds` and each member on a line, in member ID order (G5).
   * A member with no line has a row of zeros. Totals move live as members tap.
   */
  readonly members: readonly ItemMemberBreakdown[];
  /** Lines with no member, in receipt order. */
  readonly unassigned: readonly UnassignedReceiptLine[];
  /** The part of the receipt that no member carries yet. All 0 when every line is assigned. */
  readonly unassignedAmounts: ItemAmounts;
  /** The whole receipt. `receipt.total` equals the sum of member totals plus `unassignedAmounts`. */
  readonly receipt: ItemAmounts;
  /** Why the receipt is still open (I21), or null. */
  readonly assignmentIssue: ItemAssignmentIssue | null;
  /** True when the expense counts in balances: every line assigned and every save rule holds. */
  readonly counts: boolean;
  /** The SplitError code that blocks counting, or null. */
  readonly saveError: SplitErrorCode | null;
}

const ZERO: Omit<ItemMemberBreakdown, 'member_id'> = {
  items: 0,
  discount: 0,
  tax: 0,
  service: 0,
  tip: 0,
  total: 0,
};

/**
 * Live per-member totals for the assign screen (M5-04). Pass every member the screen lists in
 * `memberIds` (for example all active members), so each gets a row. Throws SplitError only for
 * malformed inputs.
 */
export function receiptAssignView(
  inputs: ItemSplitInputs,
  memberIds: readonly MemberId[] = [],
): ReceiptAssignView {
  const preview = itemSplitPreview(inputs);
  const rows = new Map<string, ItemMemberBreakdown>();
  for (const id of memberIds) rows.set(id, { member_id: id, ...ZERO });
  for (const m of preview.members) rows.set(m.member_id, m);
  const members = [...rows.values()].sort((a, b) => compareMemberIds(a.member_id, b.member_id));
  return {
    members,
    unassigned: unassignedReceiptLines(inputs),
    unassignedAmounts: preview.unassigned,
    receipt: preview.receipt,
    assignmentIssue: preview.assignmentIssue,
    counts: preview.saveError === null,
    saveError: preview.saveError,
  };
}

/** Lines with no member (or member weights that sum to 0), in receipt order. */
export function unassignedReceiptLines(inputs: ItemSplitInputs): UnassignedReceiptLine[] {
  const out: UnassignedReceiptLine[] = [];
  inputs.items.forEach((line, index) => {
    if (line.assignees.every((a) => a.weight === 0)) {
      out.push({ item_id: line.item_id, price: line.price, index });
    }
  });
  return out;
}

/** The item split inputs of an expense, or null when it uses another split method. */
export function expenseReceiptInputs(data: ExpenseCreatedPayload): ItemSplitInputs | null {
  return data.split.method === 'item' ? data.split.inputs : null;
}
