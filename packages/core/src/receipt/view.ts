import { defined } from '../lookup';
import type { ItemId, MemberId } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import {
  itemSplitPreview,
  type ItemAmounts,
  type ItemAssignmentIssue,
  type ItemLineTax,
  type ItemMemberBreakdown,
  type ItemMemberTax,
  type ItemSplitInputs,
  type ItemTaxGroupSummary,
  type ItemTaxTotals,
} from '../split/item';
import type { SplitErrorCode } from '../split/errors';

/** One line that still needs a member, for the assign screen. */
export interface UnassignedReceiptLine {
  readonly item_id: ItemId;
  readonly price: number;
  readonly index: number;
}

/** What the assign screen shows (05 User flows g, elements 4 to 7). */
export interface ReceiptAssignView {
  readonly members: readonly ItemMemberBreakdown[];
  readonly unassigned: readonly UnassignedReceiptLine[];
  readonly unassignedAmounts: ItemAmounts;
  readonly receipt: ItemAmounts;
  /** Why the receipt is still open (I21), or null. */
  readonly assignmentIssue: ItemAssignmentIssue | null;
  readonly counts: boolean;
  readonly saveError: SplitErrorCode | null;
  readonly taxIncluded: boolean;
  readonly lines: readonly ItemLineTax[];
  readonly memberTaxes: readonly ItemMemberTax[];
  readonly unassignedTax: ItemTaxTotals;
  readonly receiptTax: ItemTaxTotals;
  readonly taxGroups: readonly ItemTaxGroupSummary[];
  readonly untypedTax: number;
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
 * Live per-member totals for the assign screen. Pass every member the screen lists in `memberIds`
 * (for example all active members), so each gets a row.
 */
export function receiptAssignView(
  inputs: ItemSplitInputs,
  memberIds: readonly MemberId[] = [],
): ReceiptAssignView {
  const preview = itemSplitPreview(inputs);
  const rows = new Map<string, ItemMemberBreakdown>();
  const taxRows = new Map<string, ItemMemberTax>();
  for (const id of memberIds) {
    rows.set(id, { member_id: id, ...ZERO });
    taxRows.set(id, { member_id: id, net: 0, tax: 0, total: 0 });
  }
  for (const m of preview.members) rows.set(m.member_id, m);
  for (const t of preview.memberTaxes) taxRows.set(t.member_id, t);
  const members = [...rows.values()].sort((a, b) => compareMemberIds(a.member_id, b.member_id));
  const memberTaxes = members.map((m) => defined(taxRows.get(m.member_id), 'member tax row'));
  return {
    taxIncluded: inputs.tax_included,
    lines: preview.lines,
    memberTaxes,
    unassignedTax: preview.unassignedTax,
    receiptTax: preview.receiptTax,
    taxGroups: preview.taxGroups,
    untypedTax: preview.untypedTax,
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
