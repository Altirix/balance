import type { ItemId, MemberId } from '@balance/schema';
import { allocate, compareMemberIds } from '../money/allocate';
import { MONEY_MAX_ABS } from '../money/limits';
import { SplitError, type SplitErrorCode } from './errors';
import { SPLIT_ITEM_WEIGHT_MAX } from './limits';
import type {
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandler,
  SplitInputsOf,
} from './types';
import { assertMembers, assertMinorAmount, exactSum, resolveContext } from './validate';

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
  /** Part of the tip. */
  readonly tip: number;
  /** items + discount + tax + tip. */
  readonly total: number;
}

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
  /** The whole receipt: sum(prices), -discount, tax (0 if included), tip, and the total (I14). */
  readonly receipt: ItemAmounts;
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

function amounts(items: number, discount: number, tax: number, tip: number): ItemAmounts {
  return { items, discount, tax, tip, total: items + discount + tax + tip };
}

/**
 * Section 3 steps 1 to 3 without the save rules. Throws SplitError on malformed input.
 * Unassigned lines go to one extra allocation key, so parts always sum to the receipt.
 */
function breakdown(inputs: ItemSplitInputs, context: ResolvedSplitContext | null): Breakdown {
  const { items, discount, tax, tax_included: taxIncluded, tip } = inputs;
  assertReceiptAmount(discount, 'discount');
  assertReceiptAmount(tax, 'tax');
  assertReceiptAmount(tip, 'tip');

  const subtotals = new Map<string, number>();
  for (const item of items) {
    assertReceiptAmount(item.price, `price of ${item.item_id}`);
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
  const itemsSum = exactSum(items.map((i) => i.price));
  if (itemsSum > BigInt(MONEY_MAX_ABS)) {
    throw new SplitError(
      'MONEY_OUT_OF_RANGE',
      `item prices sum to ${itemsSum}, above ${MONEY_MAX_ABS}`,
    );
  }

  // Step 1: each assigned line, allocate(price, assignees, weights). Every sum is <= itemsSum.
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

  // Steps 2 and 3: discount, tax (when not included) and tip, each its own allocate() over s(m).
  const memberIds = [...subtotals.keys()].sort(compareMemberIds);
  const keys = [...memberIds];
  const weights = memberIds.map((id) => subtotals.get(id) ?? 0);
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
  const tipParts = spread(tip);

  const members = memberIds.map((id, i) => ({
    member_id: id as MemberId,
    ...amounts(
      weights[i] as number,
      discountParts[i] as number,
      taxParts[i] as number,
      tipParts[i] as number,
    ),
  }));
  // The rest of each line stays with the unassigned part. Values are safe integers (<= 3 x max).
  const carried = (parts: readonly number[]): number =>
    Number(exactSum(parts.slice(0, memberIds.length)));
  const receipt = amounts(Number(itemsSum), 0 - discount, taxAdded, tip);
  const unassignedAmounts = amounts(
    unassignedItems,
    noNegativeZero(receipt.discount - carried(discountParts)),
    receipt.tax - carried(taxParts),
    receipt.tip - carried(tipParts),
  );
  return { members, unassigned, unassignedAmounts, receipt };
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
      `items - discount + tax + tip = ${b.receipt.total}, not ${total} (I14)`,
    );
  }
  if (b.receipt.items === 0) {
    throw new SplitError('NO_ASSIGNED_ITEMS', 'all item subtotals are 0');
  }
  if (inputs.discount > b.receipt.items) {
    throw new SplitError(
      'ITEM_DISCOUNT_EXCEEDS_ITEMS',
      `discount ${inputs.discount} exceeds the item sum ${b.receipt.items}`,
    );
  }
}

/**
 * Item split (section 3, D21). Each line: allocate(price, assignees, weights). Then discount,
 * tax (when not included) and tip each: allocate(amount, members, item subtotals s(m)).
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
 * Throws SplitError only for malformed input: bad amounts or weights, duplicate members, and
 * members outside the group when `context` is given.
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
    saveError,
  };
}
