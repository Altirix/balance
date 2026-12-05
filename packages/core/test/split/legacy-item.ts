/*
 * Frozen copy of the item split as it was before tax groups (04 Algorithms section 3.11). Tests
 * compare the current code with it on receipts without tax fields: old events must fold to exactly
 * the same result. Do not change this file when the item split changes.
 */
import { MAX_RECEIPT_ASSIGNEE_ENTRIES, type ItemId, type MemberId } from '@balance/schema';
import { allocate, compareMemberIds } from '../../src/money/allocate';
import { MONEY_MAX_ABS } from '../../src/money/limits';
import { SplitError, type SplitErrorCode } from '../../src/split/errors';
import { SPLIT_ITEM_WEIGHT_MAX } from '../../src/split/limits';
import type {
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandler,
  SplitInputsOf,
} from '../../src/split/types';
import {
  assertMembers,
  assertMinorAmount,
  exactSum,
  resolveContext,
} from '../../src/split/validate';

/** Inputs of the item split, exactly the schema `ItemSplitInputs` type. */
export type ItemSplitInputs = SplitInputsOf<'item'>;

/** Amounts of one receipt part, in minor units. Discount is 0 or negative. */
export interface ItemAmounts {
  /** Sum of item portions. */
  readonly items: number;
  /** Part of the receipt discount, 0 or negative. */
  readonly discount: number;
  /** Part of the tax. Always 0 when the tax is included in the prices. */
  readonly tax: number;
  /** Part of the service charge. 0 when the receipt has none. */
  readonly service: number;
  /** Part of the tip. */
  readonly tip: number;
  /** items + discount + tax + service + tip. */
  readonly total: number;
}

/**
 * Why the assignment of an item split is not complete. An item split with one of
 * these is an open receipt: it is stored, but its shares equal its payer lines, so it does not
 * count in balances until every line has a member (I21).
 * - `ITEM_UNASSIGNED`: a line has no assignee.
 * - `ITEM_WEIGHT_SUM_ZERO`: the assignee weights of a line sum to 0.
 * - `ITEM_SUBTOTAL_NEGATIVE`: a member has only discount lines, so their item subtotal is below 0.
 */
export type ItemAssignmentIssue =
  'ITEM_UNASSIGNED' | 'ITEM_WEIGHT_SUM_ZERO' | 'ITEM_SUBTOTAL_NEGATIVE';

/** What one member owes on an item split, part by part (section 3.3 table). */
export interface ItemMemberBreakdown extends ItemAmounts {
  readonly member_id: MemberId;
}

/** Live breakdown of an item split for the item assignment screen. */
export interface ItemSplitPreview {
  /** One row for each member named on a line, in member ID order (G5). */
  readonly members: ItemMemberBreakdown[];
  /** Lines with no assignee or with assignee weights that sum to 0, in input order. */
  readonly unassignedItemIds: ItemId[];
  /** Parts of the receipt that no member carries yet. All 0 when every line is assigned. */
  readonly unassigned: ItemAmounts;
  /**
   * The whole receipt: sum(prices), -discount, tax (0 if included), service, tip, and the total
   * (I14).
   */
  readonly receipt: ItemAmounts;
  /** The first assignment issue in input order, or null when every line is assigned and valid. */
  readonly assignmentIssue: ItemAssignmentIssue | null;
  /**
   * The SplitError code that saving these inputs with amount `receipt.total` gives, or null.
   * Save is possible only when this is null.
   */
  readonly saveError: SplitErrorCode | null;
}

type UnassignedReason = 'ITEM_UNASSIGNED' | 'ITEM_WEIGHT_SUM_ZERO';

interface Breakdown {
  readonly members: ItemMemberBreakdown[];
  readonly unassigned: { readonly itemId: ItemId; readonly reason: UnassignedReason }[];
  readonly unassignedAmounts: ItemAmounts;
  readonly receipt: ItemAmounts;
  /** First member, in member ID order, whose item subtotal is below 0. */
  readonly negativeMember: MemberId | null;
}

/**
 * Allocation key for the unassigned part in the preview. It sorts after every member ID (G5),
 * so real members win ties. It is not a UUID, so it never equals a member ID.
 */
const UNASSIGNED_KEY = '\u{10FFFF}unassigned';

function assertReceiptAmount(amount: number, what: string): void {
  assertMinorAmount(amount, what);
  if (amount < 0) {
    throw new SplitError('ITEM_AMOUNT_NEGATIVE', `${what} ${amount} is negative`);
  }
}

function assertNoDuplicates(ids: readonly string[], itemId: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new SplitError('DUPLICATE_MEMBER', `assignee ${id} appears twice on ${itemId}`, id);
    }
    seen.add(id);
  }
}

function noNegativeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function amounts(
  items: number,
  discount: number,
  tax: number,
  service: number,
  tip: number,
): ItemAmounts {
  return { items, discount, tax, service, tip, total: items + discount + tax + service + tip };
}

/** Throws MONEY_OUT_OF_RANGE when a bigint sum leaves the money range. */
function assertSumInRange(sum: bigint, what: string): void {
  if (sum > BigInt(MONEY_MAX_ABS) || sum < -BigInt(MONEY_MAX_ABS)) {
    throw new SplitError('MONEY_OUT_OF_RANGE', `${what} sum to ${sum}, outside ${MONEY_MAX_ABS}`);
  }
}

/** Assignee entries of an item split: the sum of `assignees.length` over all lines (M5 review, U1). */
export function receiptAssigneeEntries(inputs: Pick<ItemSplitInputs, 'items'>): number {
  let entries = 0;
  for (const item of inputs.items) entries += item.assignees.length;
  return entries;
}

/**
 * Throws RECEIPT_TOO_LARGE when an item split holds more than `MAX_RECEIPT_ASSIGNEE_ENTRIES`
 * assignee entries (M5 security review, U1). The cost of a breakdown follows this number, so
 * the check runs first, before any allocation.
 */
export function assertReceiptSize(inputs: Pick<ItemSplitInputs, 'items'>): void {
  const entries = receiptAssigneeEntries(inputs);
  if (entries > MAX_RECEIPT_ASSIGNEE_ENTRIES) {
    throw new SplitError(
      'RECEIPT_TOO_LARGE',
      `the receipt has ${entries} assignee entries, more than ${MAX_RECEIPT_ASSIGNEE_ENTRIES}`,
    );
  }
}

/**
 * Section 3 steps 1 to 3 without the save rules. Throws SplitError on malformed input.
 * Unassigned lines go to one extra allocation key, so parts always sum to the receipt.
 * A negative price is a discount line: it lowers the subtotal of its assignees.
 * Proportional lines use max(0, s(m)) as weights, so a member whose subtotal is below 0 (an
 * assignment issue) gets none of them; the save rules refuse that state.
 */
function breakdown(inputs: ItemSplitInputs, context: ResolvedSplitContext | null): Breakdown {
  assertReceiptSize(inputs);
  const { items, discount, tax, tax_included: taxIncluded, tip } = inputs;
  const service = inputs.service ?? 0;
  assertReceiptAmount(discount, 'discount');
  assertReceiptAmount(tax, 'tax');
  assertReceiptAmount(service, 'service charge');
  assertReceiptAmount(tip, 'tip');

  const subtotals = new Map<string, number>();
  for (const item of items) {
    assertMinorAmount(item.price, `price of ${item.item_id}`);
    const ids = item.assignees.map((a) => a.member_id);
    if (context === null) assertNoDuplicates(ids, item.item_id);
    else assertMembers(ids, context, `assignee of ${item.item_id}`);
    for (const a of item.assignees) {
      const w = a.weight;
      if (!Number.isSafeInteger(w) || w < 0 || w > SPLIT_ITEM_WEIGHT_MAX) {
        throw new SplitError(
          'WEIGHT_OUT_OF_RANGE',
          `weight ${String(w)} of ${a.member_id} on ${item.item_id} is not an integer 0 to ${SPLIT_ITEM_WEIGHT_MAX}`,
          a.member_id,
        );
      }
      subtotals.set(a.member_id, 0);
    }
  }
  // Positive and negative lines each stay in range, so every partial sum is a safe integer.
  assertSumInRange(exactSum(items.map((i) => Math.max(i.price, 0))), 'item prices');
  assertSumInRange(exactSum(items.map((i) => Math.min(i.price, 0))), 'discount lines');
  const itemsSum = exactSum(items.map((i) => i.price));

  // Step 1: each assigned line, allocate(price, assignees, weights). A negative price mirrors.
  const unassigned: { itemId: ItemId; reason: UnassignedReason }[] = [];
  let unassignedItems = 0;
  for (const item of items) {
    const ids = item.assignees.map((a) => a.member_id);
    const lineWeights = item.assignees.map((a) => a.weight);
    if (ids.length === 0 || exactSum(lineWeights) === 0n) {
      const reason = ids.length === 0 ? 'ITEM_UNASSIGNED' : 'ITEM_WEIGHT_SUM_ZERO';
      unassigned.push({ itemId: item.item_id, reason });
      unassignedItems += item.price;
      continue;
    }
    const parts = allocate(item.price, ids, lineWeights);
    ids.forEach((id, i) => subtotals.set(id, (subtotals.get(id) ?? 0) + (parts[i] as number)));
  }

  // Steps 2 and 3: discount, tax (when not included), service, and tip, each its own allocate()
  // over s(m).
  const memberIds = [...subtotals.keys()].sort(compareMemberIds);
  const keys = [...memberIds];
  const itemParts = memberIds.map((id) => subtotals.get(id) ?? 0);
  const weights = itemParts.map((v) => Math.max(v, 0));
  if (unassignedItems > 0) {
    keys.push(UNASSIGNED_KEY);
    weights.push(unassignedItems);
  }
  const taxAdded = taxIncluded ? 0 : tax;
  const spread = (amount: number): number[] => {
    if (weights.some((w) => w > 0)) return allocate(amount, keys, weights);
    // No item value at all: nothing to spread over, so the whole line stays unassigned.
    return keys.map(() => 0);
  };
  const discountParts = spread(0 - discount);
  const taxParts = spread(taxAdded);
  const serviceParts = spread(service);
  const tipParts = spread(tip);

  const members = memberIds.map((id, i) => ({
    member_id: id as MemberId,
    ...amounts(
      itemParts[i] as number,
      noNegativeZero(discountParts[i] as number),
      taxParts[i] as number,
      serviceParts[i] as number,
      tipParts[i] as number,
    ),
  }));
  // The rest of each line stays with the unassigned part. Values are safe integers (<= 5 x max).
  const carried = (parts: readonly number[]): number =>
    Number(exactSum(parts.slice(0, memberIds.length)));
  const receipt = amounts(Number(itemsSum), noNegativeZero(0 - discount), taxAdded, service, tip);
  const unassignedAmounts = amounts(
    Number(itemsSum - exactSum(itemParts)),
    noNegativeZero(receipt.discount - carried(discountParts)),
    receipt.tax - carried(taxParts),
    receipt.service - carried(serviceParts),
    receipt.tip - carried(tipParts),
  );
  const negativeIndex = itemParts.findIndex((v) => v < 0);
  const negativeMember = negativeIndex < 0 ? null : (memberIds[negativeIndex] as MemberId);
  return { members, unassigned, unassignedAmounts, receipt, negativeMember };
}

/** The assignment issue of a breakdown (see `ItemAssignmentIssue`), or null. */
function assignmentIssueOf(b: Breakdown): ItemAssignmentIssue | null {
  const first = b.unassigned[0];
  if (first !== undefined) return first.reason;
  return b.negativeMember === null ? null : 'ITEM_SUBTOTAL_NEGATIVE';
}

/**
 * The receipt rules of section 3 that do not depend on who has which line: the receipt has lines,
 * a total above 0 that equals the sum (I14), an item sum above 0, and a discount of at most the
 * item sum. An open receipt (I21) must pass them too. Throws SplitError.
 */
function assertReceiptRules(total: number, inputs: ItemSplitInputs, b: Breakdown): void {
  if (inputs.items.length === 0) {
    throw new SplitError('NO_ASSIGNED_ITEMS', 'the receipt has no items');
  }
  if (total < 0) {
    throw new SplitError(
      'ITEM_REFUND_UNSUPPORTED',
      `item split amount ${total} is negative; record a refund with another method (D31)`,
    );
  }
  if (b.receipt.total !== total) {
    throw new SplitError(
      'RECEIPT_TOTAL_MISMATCH',
      `items - discount + tax + service + tip = ${b.receipt.total}, not ${total} (I14)`,
    );
  }
  if (b.receipt.items <= 0) {
    throw new SplitError('NO_ASSIGNED_ITEMS', `the item sum ${b.receipt.items} is not above 0`);
  }
  if (inputs.discount > b.receipt.items) {
    throw new SplitError(
      'ITEM_DISCOUNT_EXCEEDS_ITEMS',
      `discount ${inputs.discount} exceeds the item sum ${b.receipt.items}`,
    );
  }
}

/** Applies the save rules of section 3 to a breakdown. Throws SplitError. */
function assertSavable(total: number, inputs: ItemSplitInputs, b: Breakdown): void {
  const first = b.unassigned[0];
  if (first !== undefined) {
    const message =
      first.reason === 'ITEM_UNASSIGNED'
        ? `item ${first.itemId} has no assignee`
        : `assignee weights of item ${first.itemId} sum to 0`;
    throw new SplitError(first.reason, message);
  }
  assertReceiptRules(total, inputs, b);
  if (b.negativeMember !== null) {
    throw new SplitError(
      'ITEM_SUBTOTAL_NEGATIVE',
      `the item subtotal of ${b.negativeMember} is below 0; assign a discount line with an item`,
      b.negativeMember,
    );
  }
}

/**
 * Item split (section 3, D21). Each line: allocate(price, assignees, weights). Then discount,
 * tax (when not included), service, and tip each: allocate(amount, members, item subtotals s(m)).
 * Ties go to the lowest member ID (D10, G5). Returns one line for each assignee.
 */
export const itemShares: SplitHandler<'item'> = (total, inputs, context) => {
  const b = breakdown(inputs, context);
  assertSavable(total, inputs, b);
  return b.members.map((m): ShareLine => ({ member_id: m.member_id, amount: m.total }));
};

/**
 * Live per-member breakdown for the item assignment screen ("Each member owes").
 * Lines without an assignee are reported in `unassignedItemIds`, not thrown, and their part of
 * the receipt is in `unassigned`. Always: sum(members.total) + unassigned.total == receipt.total.
 * When `saveError` is null, `members` equals what `computeShares(receipt.total, ...)` gives.
 * Throws SplitError only for malformed input: bad amounts or weights, duplicate members, members
 * outside the group when `context` is given, and more than `MAX_RECEIPT_ASSIGNEE_ENTRIES` assignee
 * entries (`RECEIPT_TOO_LARGE`).
 */
export function itemSplitPreview(
  inputs: ItemSplitInputs,
  context?: SplitContext,
): ItemSplitPreview {
  const resolved = context === undefined ? null : resolveContext(context);
  const b = breakdown(inputs, resolved);
  let saveError: SplitErrorCode | null = null;
  if (b.receipt.total === 0) saveError = 'EXPENSE_ZERO';
  else if (b.receipt.total > MONEY_MAX_ABS) saveError = 'MONEY_OUT_OF_RANGE';
  else {
    try {
      assertSavable(b.receipt.total, inputs, b);
    } catch (error) {
      if (!(error instanceof SplitError)) throw error;
      saveError = error.code;
    }
  }
  return {
    members: b.members,
    unassignedItemIds: b.unassigned.map((u) => u.itemId),
    unassigned: b.unassignedAmounts,
    receipt: b.receipt,
    assignmentIssue: assignmentIssueOf(b),
    saveError,
  };
}

/**
 * The assignment issue of an item split, or null when every line has a member and no member's
 * item subtotal is below 0. An item split with an issue is an open receipt (I21).
 * Throws SplitError only for malformed input (bad amounts, weights, or duplicate assignees).
 */
export function itemAssignmentIssue(inputs: ItemSplitInputs): ItemAssignmentIssue | null {
  return assignmentIssueOf(breakdown(inputs, null));
}

/**
 * Checks the receipt rules of an open receipt (I21): the rules of section 3 that do not depend on
 * the assignment. Returns the SplitError code, or null when they hold.
 */
export function openReceiptError(total: number, inputs: ItemSplitInputs): SplitErrorCode | null {
  try {
    assertReceiptRules(total, inputs, breakdown(inputs, null));
    return null;
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    return error.code;
  }
}

/**
 * What the fold needs of one item split at one total, from one breakdown (M5 security review,
 * U1). Each field equals what the separate functions give for the same inputs and total:
 * - `issue`: `itemAssignmentIssue(inputs)`. Not null for an open receipt (I21).
 * - `receiptError`: the error of the receipt rules that do not depend on the assignment
 *   (`openReceiptError` gives its code), or null.
 * - `members`: when `issue` and `receiptError` are both null, what `itemShares(total, ...)` gives,
 *   in member ID order. Else null.
 */
export interface ItemSplitFacts {
  readonly issue: ItemAssignmentIssue | null;
  readonly receiptError: SplitError | null;
  readonly members: ShareLine[] | null;
}

/**
 * One breakdown of an item split at `total`, for the fold (M5 review, U1). The breakdown checks the
 * assignees against `context` like `computeShares` does, so a malformed split throws the same
 * SplitError as `computeShares(total, split, context)`.
 */
export function itemSplitFacts(
  total: number,
  inputs: ItemSplitInputs,
  context: SplitContext,
): ItemSplitFacts {
  const b = breakdown(inputs, resolveContext(context));
  const issue = assignmentIssueOf(b);
  let receiptError: SplitError | null = null;
  try {
    assertReceiptRules(total, inputs, b);
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    receiptError = error;
  }
  const members =
    issue === null && receiptError === null
      ? b.members.map((m): ShareLine => ({ member_id: m.member_id, amount: m.total }))
      : null;
  return { issue, receiptError, members };
}
