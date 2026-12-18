import {
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  type ItemFee,
  type ItemId,
  type MemberId,
  type ServiceSplit,
  MAX_WEIGHT_THOUSANDTHS,
} from '@balance/schema';
import { allocate, compareMemberIds } from '../money/allocate';
import { MONEY_MAX_ABS } from '../money/limits';
import { SplitError, type SplitErrorCode } from './errors';
import type {
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandler,
  SplitInputsOf,
} from './types';
import { assertMembers, assertMinorAmount, exactSum, resolveContext } from './validate';

/** Service split of an item split whose `service_split` is absent: in proportion (section 3.16). */
export const SPLIT_SERVICE_DEFAULT: Readonly<ServiceSplit> = Object.freeze({
  mode: 'proportional',
});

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

/** Net, tax, and total of one part of a receipt (04 section 3.11). `net + tax == total`. */
export interface ItemTaxTotals {
  /** The part without tax: `total - tax`. */
  readonly net: number;
  /**
   * Tax in this part: the tax added on top when the prices are before tax, or the tax inside the
   * prices when `tax_included` is true. Never moves the total in the second case.
   */
  readonly tax: number;
  /** What this part pays, the same as `ItemAmounts.total`. */
  readonly total: number;
}

/** Net, tax, and total of one member. */
export interface ItemMemberTax extends ItemTaxTotals {
  readonly member_id: MemberId;
}

/** Tax of one receipt line, for display (04 section 3.11). */
export interface ItemLineTax {
  readonly item_id: ItemId;
  /** Position of the line on the receipt, from 0. */
  readonly index: number;
  readonly tax_code: string | null;
  /** Rate of the tax group of the line, a percent text, or null. */
  readonly rate: string | null;
  /** The stored line price (after the coupon). */
  readonly price: number;
  /** Coupon taken off the line, 0 when none. The list price is `price + coupon`. */
  readonly coupon: number;
  /** Line amount without tax. */
  readonly net: number;
  /** Tax of the line, added or included. */
  readonly tax: number;
  /** Line amount with tax. */
  readonly gross: number;
  /**
   * True when the members of the line pay exactly `tax`: a line with a tax code, or a receipt
   * with no untyped tax. False when `tax` holds a part of the untyped tax, which members pay in
   * proportion to their subtotals, so the line value is only a guide.
   */
  readonly tax_exact: boolean;
}

/** One tax group of a receipt, with the sums of its lines. */
export interface ItemTaxGroupSummary extends ItemTaxTotals {
  readonly code: string;
  readonly rate: string | null;
  /** Number of lines with this code. */
  readonly lines: number;
}

/** Live breakdown of an item split for the item assignment screen. */
export interface ItemSplitPreview {
  /**
   * One row for each member named on a line, and for the member who pays the whole service
   * charge (I26), in member ID order (G5).
   */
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
  /** Net, tax, and total of each member, in the order of `members`. */
  readonly memberTaxes: ItemMemberTax[];
  /** Net, tax, and total of the part no member carries yet. */
  readonly unassignedTax: ItemTaxTotals;
  /** Net, tax, and total of the whole receipt. `tax` is the tax input, added or included. */
  readonly receiptTax: ItemTaxTotals;
  /** Tax of each line, in receipt order. */
  readonly lines: ItemLineTax[];
  /** One row for each tax group, in input order. Empty for a receipt without tax groups. */
  readonly taxGroups: ItemTaxGroupSummary[];
  /** The tax that no group holds: `tax - sum(group amounts)`. */
  readonly untypedTax: number;
}

type UnassignedReason = 'ITEM_UNASSIGNED' | 'ITEM_WEIGHT_SUM_ZERO';

interface Breakdown {
  readonly members: ItemMemberBreakdown[];
  /** Tax of each member, added or included, in the order of `members`. */
  readonly memberTax: number[];
  readonly lines: ItemLineTax[];
  readonly taxGroups: ItemTaxGroupSummary[];
  readonly untypedTax: number;
  readonly unassigned: { readonly itemId: ItemId; readonly reason: UnassignedReason }[];
  readonly unassignedAmounts: ItemAmounts;
  readonly receipt: ItemAmounts;
  /** First member, in member ID order, whose item subtotal or total is below 0. */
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

/** The service split of an item split, with the default for an absent field (I26). */
export function serviceSplitOf(inputs: Pick<ItemSplitInputs, 'service_split'>): ServiceSplit {
  return inputs.service_split ?? SPLIT_SERVICE_DEFAULT;
}

/**
 * The `service_split` field to write for a receipt: none when the service is 0 or the rule is the
 * default, so a receipt that keeps the default gives the same inputs as before the field existed.
 * The one place that decides this, for core drafts and for the app forms.
 */
export function serviceSplitInput(
  service: number,
  rule: ServiceSplit | null | undefined,
): { service_split?: ServiceSplit } {
  if (service <= 0 || rule === null || rule === undefined || rule.mode === 'proportional') {
    return {};
  }
  return { service_split: rule.mode === 'member' ? { ...rule } : { mode: rule.mode } };
}

/** The rule of the tip or the receipt discount, with the default for an absent field (I26). */
export function chargeSplitOf(
  inputs: Pick<ItemSplitInputs, 'tip_split' | 'discount_split'>,
  charge: 'tip' | 'discount',
): ServiceSplit {
  return (charge === 'tip' ? inputs.tip_split : inputs.discount_split) ?? SPLIT_SERVICE_DEFAULT;
}

/**
 * The `tip_split` or `discount_split` field to write: none when the amount is 0 or the rule is the
 * default, so a receipt that keeps the default gives the same inputs as before the fields existed.
 */
export function chargeSplitInput(
  charge: 'tip' | 'discount',
  amount: number,
  rule: ServiceSplit | null | undefined,
): { tip_split?: ServiceSplit } | { discount_split?: ServiceSplit } {
  const { service_split: split } = serviceSplitInput(amount, rule);
  if (split === undefined) return {};
  return charge === 'tip' ? { tip_split: split } : { discount_split: split };
}

/**
 * Member IDs that an item split names: every assignee, and each member who pays a whole fee or
 * the whole service charge (I26). Group membership of each is checked (I06).
 */
export function itemSplitMemberIds(
  inputs: Pick<
    ItemSplitInputs,
    'items' | 'service' | 'service_split' | 'fees' | 'tip_split' | 'discount_split'
  >,
): string[] {
  const ids = inputs.items.flatMap((i) => i.assignees.map((a) => a.member_id as string));
  for (const fee of [...feeRules(inputs), ...chargeRules(inputs)]) {
    if (fee.split.mode === 'member') ids.push(fee.split.member_id);
  }
  return ids;
}

/** A fee as the fold reads it: an amount (0 for an old receipt's absent service) and its rule. */
interface FeeRule {
  readonly amount: number;
  readonly split: ServiceSplit;
}

/**
 * The fees of a receipt with their rules: the named `fees`, or the single service charge of a
 * receipt from before them (amount 0 when absent, so its rule is still checked as before).
 */
function feeRules(
  inputs: Pick<ItemSplitInputs, 'service' | 'service_split' | 'fees'>,
): readonly FeeRule[] {
  return inputs.fees ?? [{ amount: inputs.service ?? 0, split: serviceSplitOf(inputs) }];
}

/** The tip and the receipt discount as rules (the discount as its amount, 0 or more). */
function chargeRules(
  inputs: Pick<ItemSplitInputs, 'tip_split' | 'discount_split'> & {
    tip?: number;
    discount?: number;
  },
): readonly FeeRule[] {
  return [
    { amount: inputs.tip ?? 0, split: chargeSplitOf(inputs, 'tip') },
    { amount: inputs.discount ?? 0, split: chargeSplitOf(inputs, 'discount') },
  ];
}

/**
 * The fees of a receipt as one list: its named `fees`, or the service charge of an older receipt
 * as one unnamed fee (none when it has no service). Views and drafts read this, not `service`.
 */
export function receiptFees(
  inputs: Pick<ItemSplitInputs, 'service' | 'service_split' | 'fees'>,
): readonly ItemFee[] {
  if (inputs.fees !== undefined) return inputs.fees;
  const service = inputs.service ?? 0;
  return service > 0 ? [{ amount: service, split: serviceSplitOf(inputs) }] : [];
}

/**
 * The service charge of each allocation key (I26). `keys` are the members in ID order, then the
 * unassigned key when some lines have no member. `proportional`: by the item subtotal weights.
 * `equal`: one equal part for each member with an item weight above 0 (`withItems`). `member`:
 * all of it to that member. With nobody to carry it, every part is 0 and the service stays
 * unassigned, as the proportional rule does when no line has value.
 */
function serviceParts(
  service: number,
  rule: ServiceSplit,
  keys: readonly string[],
  weights: readonly number[],
  withItems: ReadonlySet<string>,
): number[] {
  if (service === 0) return keys.map(() => 0);
  const over =
    rule.mode === 'proportional'
      ? weights
      : keys.map((k) =>
          (rule.mode === 'equal' ? withItems.has(k) : k === rule.member_id) ? 1 : 0,
        );
  if (!over.some((w) => w > 0)) return keys.map(() => 0);
  return allocate(service, keys, over);
}

/** Allocation keys for receipt lines: the position, so ties go to the earlier line. */
function lineKeys(count: number): string[] {
  return Array.from({ length: count }, (_, i) => String(i).padStart(4, '0'));
}

/**
 * Shares `total` (0 or more) over lines in proportion to their signed prices, whose sum must be
 * above 0 (04 section 3.11). Without negative prices this is `allocate(total, lines, prices)`.
 * With negative lines (coupons with a tax code), the negative lines together get
 * `-round(total x Q / N)` (Q the size of their sum, N the sum of all prices, half up), shared over
 * them by size, and the positive lines get `total` plus that amount, shared by price. The parts
 * sum to `total`. Ties go to the earlier line.
 */
export function allocateByPrice(total: number, prices: readonly number[]): number[] {
  if (total === 0) return prices.map(() => 0);
  const keys = lineKeys(prices.length);
  if (prices.every((p) => p >= 0)) return allocate(total, keys, prices);
  const n = exactSum(prices);
  const q = exactSum(prices.map((p) => Math.max(-p, 0)));
  const negTotal = (2n * BigInt(total) * q + n) / (2n * n);
  const posTotal = BigInt(total) + negTotal;
  assertSumInRange(posTotal, 'tax on the positive lines of a group');
  const pos = allocate(
    Number(posTotal),
    keys,
    prices.map((p) => Math.max(p, 0)),
  );
  const neg = allocate(
    Number(negTotal),
    keys,
    prices.map((p) => Math.max(-p, 0)),
  );
  return pos.map((v, i) => v - (neg[i] as number));
}

/** The tax groups of a receipt, checked, with the tax of each line that has a code. */
interface TaxPlan {
  readonly groups: readonly { code: string; rate: string | null; amount: number }[];
  /** Tax of each line from its group, 0 for a line with no code. */
  readonly lineTax: number[];
  /** `tax - sum(group amounts)`. */
  readonly untyped: number;
}

/** Checks the tax groups (04 section 3.11) and shares each group amount over its lines. */
function taxPlan(inputs: ItemSplitInputs): TaxPlan {
  const groups = (inputs.tax_groups ?? []).map((g) => ({
    code: g.code,
    rate: g.rate ?? null,
    amount: g.amount,
  }));
  const byCode = new Map<string, number>();
  groups.forEach((g, i) => {
    if (byCode.has(g.code)) {
      throw new SplitError('ITEM_TAX_GROUP_DUPLICATE', `tax code ${g.code} appears twice`);
    }
    byCode.set(g.code, i);
    assertReceiptAmount(g.amount, `tax of group ${g.code}`);
  });
  const groupSum = exactSum(groups.map((g) => g.amount));
  if (groupSum > BigInt(inputs.tax)) {
    throw new SplitError(
      'ITEM_TAX_GROUPS_EXCEED_TAX',
      `tax groups sum to ${groupSum}, more than the tax ${inputs.tax}`,
    );
  }
  const members: number[][] = groups.map(() => []);
  inputs.items.forEach((item, i) => {
    if (item.tax_code === undefined) return;
    const g = byCode.get(item.tax_code);
    if (g === undefined) {
      throw new SplitError(
        'ITEM_TAX_CODE_UNKNOWN',
        `line ${item.item_id} has tax code ${item.tax_code}, which no tax group names`,
      );
    }
    (members[g] as number[]).push(i);
  });
  const lineTax = inputs.items.map(() => 0);
  groups.forEach((g, gi) => {
    if (g.amount === 0) return;
    const indexes = members[gi] as number[];
    const prices = indexes.map((i) => (inputs.items[i] as ItemSplitInputs['items'][number]).price);
    if (indexes.length === 0 || exactSum(prices) <= 0n) {
      throw new SplitError(
        'ITEM_TAX_GROUP_EMPTY',
        `tax group ${g.code} has tax ${g.amount} but its lines do not sum above 0`,
      );
    }
    const parts = allocateByPrice(g.amount, prices);
    indexes.forEach((line, k) => {
      lineTax[line] = parts[k] as number;
    });
  });
  return { groups, lineTax, untyped: inputs.tax - Number(groupSum) };
}

/**
 * Checks each line's assignees and weights. Every assignee gets a subtotal of 0 to start;
 * `withItems` holds the members with a weight above 0 on some line (they share an equal fee).
 */
function checkAssignees(
  items: ItemSplitInputs['items'],
  context: ResolvedSplitContext | null,
): { subtotals: Map<string, number>; withItems: Set<string> } {
  const subtotals = new Map<string, number>();
  const withItems = new Set<string>();
  for (const item of items) {
    assertMinorAmount(item.price, `price of ${item.item_id}`);
    const ids = item.assignees.map((a) => a.member_id);
    if (context === null) assertNoDuplicates(ids, item.item_id);
    else assertMembers(ids, context, `assignee of ${item.item_id}`);
    for (const a of item.assignees) {
      const w = a.weight;
      if (!Number.isSafeInteger(w) || w < 0 || w > MAX_WEIGHT_THOUSANDTHS) {
        throw new SplitError(
          'WEIGHT_OUT_OF_RANGE',
          `weight ${String(w)} of ${a.member_id} on ${item.item_id} is not an integer 0 to ${MAX_WEIGHT_THOUSANDTHS}`,
          a.member_id,
        );
      }
      subtotals.set(a.member_id, 0);
      if (w > 0) withItems.add(a.member_id);
    }
  }
  return { subtotals, withItems };
}

/** The member who pays a whole fee must be in the group and gets a share line (I26). */
function addFeePayer(
  fee: FeeRule,
  context: ResolvedSplitContext | null,
  subtotals: Map<string, number>,
): void {
  if (fee.split.mode !== 'member') return;
  if (context !== null) assertMembers([fee.split.member_id], context, 'fee payer');
  if (fee.amount > 0 && !subtotals.has(fee.split.member_id)) subtotals.set(fee.split.member_id, 0);
}

/**
 * Section 3 steps 1 to 3 without the save rules. Throws SplitError on malformed input.
 * Unassigned lines go to one extra allocation key, so parts always sum to the receipt.
 * A negative price is a discount line: it lowers the subtotal of its assignees.
 * Proportional lines use max(0, s(m)) as weights, so a member whose subtotal is below 0 (an
 * assignment issue) gets none of them; the save rules refuse that state.
 * Tax groups (section 3.11): the tax of a line with a code follows its assignees like its price.
 * The untyped tax is spread over the subtotals of the lines with no code, or over all subtotals
 * when those lines carry no value. Without tax groups this is exactly the rule before them.
 */
function breakdown(inputs: ItemSplitInputs, context: ResolvedSplitContext | null): Breakdown {
  assertReceiptSize(inputs);
  const { items, discount, tax, tax_included: taxIncluded, tip } = inputs;
  const fees = feeRules(inputs);
  assertReceiptAmount(discount, 'discount');
  assertReceiptAmount(tax, 'tax');
  fees.forEach((fee, i) =>
    assertReceiptAmount(fee.amount, inputs.fees === undefined ? 'service charge' : `fee ${i + 1}`),
  );
  assertSumInRange(exactSum(fees.map((fee) => fee.amount)), 'fees');
  const service = fees.reduce((sum, fee) => sum + fee.amount, 0);
  assertReceiptAmount(tip, 'tip');

  const { subtotals, withItems } = checkAssignees(items, context);
  // I26: the member who pays a whole fee is a group member and gets a share line, with or without
  // items. A fee of 0 adds no line, as for the other rules.
  for (const fee of [...fees, ...chargeRules(inputs)]) addFeePayer(fee, context, subtotals);
  // Positive and negative lines each stay in range, so every partial sum is a safe integer.
  assertSumInRange(exactSum(items.map((i) => Math.max(i.price, 0))), 'item prices');
  assertSumInRange(exactSum(items.map((i) => Math.min(i.price, 0))), 'discount lines');
  const itemsSum = exactSum(items.map((i) => i.price));
  const plan = taxPlan(inputs);

  // Step 1: each assigned line, allocate(price, assignees, weights). A negative price mirrors.
  // The tax of a line with a code follows the same weights.
  const unassigned: { itemId: ItemId; reason: UnassignedReason }[] = [];
  const untypedSubtotals = new Map<string, number>();
  const codedTax = new Map<string, number>();
  let unassignedItems = 0;
  let unassignedUntyped = 0;
  items.forEach((item, index) => {
    const ids = item.assignees.map((a) => a.member_id);
    const lineWeights = item.assignees.map((a) => a.weight);
    const typed = item.tax_code !== undefined;
    if (ids.length === 0 || exactSum(lineWeights) === 0n) {
      const reason = ids.length === 0 ? 'ITEM_UNASSIGNED' : 'ITEM_WEIGHT_SUM_ZERO';
      unassigned.push({ itemId: item.item_id, reason });
      unassignedItems += item.price;
      if (!typed) unassignedUntyped += item.price;
      return;
    }
    const parts = allocate(item.price, ids, lineWeights);
    ids.forEach((id, i) => {
      const part = parts[i] as number;
      subtotals.set(id, (subtotals.get(id) ?? 0) + part);
      if (!typed) untypedSubtotals.set(id, (untypedSubtotals.get(id) ?? 0) + part);
    });
    const lineTax = plan.lineTax[index] as number;
    if (lineTax !== 0) {
      const taxParts = allocate(lineTax, ids, lineWeights);
      ids.forEach((id, i) => codedTax.set(id, (codedTax.get(id) ?? 0) + (taxParts[i] as number)));
    }
  });

  // Steps 2 and 3: discount, untyped tax, and tip, each its own allocate() over s(m). The service
  // follows its rule (I26).
  const memberIds = [...subtotals.keys()].sort(compareMemberIds);
  const keys = [...memberIds];
  const itemParts = memberIds.map((id) => subtotals.get(id) ?? 0);
  const weights = itemParts.map((v) => Math.max(v, 0));
  if (unassignedItems > 0) {
    keys.push(UNASSIGNED_KEY);
    weights.push(unassignedItems);
  }
  const spreadOver = (amount: number, over: readonly number[]): number[] => {
    if (over.some((w) => w > 0)) return allocate(amount, keys, over);
    // No item value at all: nothing to spread over, so the whole line stays unassigned.
    return keys.map(() => 0);
  };
  // The untyped tax goes over the lines with no code; when they carry no value, over all lines.
  const untypedWeights = memberIds.map((id) => Math.max(untypedSubtotals.get(id) ?? 0, 0));
  if (unassignedItems > 0) untypedWeights.push(Math.max(unassignedUntyped, 0));
  const untypedBase = untypedWeights.some((w) => w > 0) ? untypedWeights : weights;
  // The discount and the tip follow their rules (I26); in proportion unless they say otherwise.
  const discountParts = serviceParts(
    0 - discount,
    chargeSplitOf(inputs, 'discount'),
    keys,
    weights,
    withItems,
  );
  const untypedParts = spreadOver(plan.untyped, untypedBase);
  // Each fee follows its own rule (I26); a member's fee part is the sum over the fees.
  const feeParts = keys.map(() => 0);
  for (const fee of fees) {
    serviceParts(fee.amount, fee.split, keys, weights, withItems).forEach((part, i) => {
      feeParts[i] = (feeParts[i] as number) + part;
    });
  }
  const tipParts = serviceParts(tip, chargeSplitOf(inputs, 'tip'), keys, weights, withItems);
  const memberTax = memberIds.map((id, i) => (codedTax.get(id) ?? 0) + (untypedParts[i] as number));
  const taxAdded = taxIncluded ? 0 : tax;

  const members = memberIds.map((id, i) => ({
    member_id: id as MemberId,
    ...amounts(
      itemParts[i] as number,
      noNegativeZero(discountParts[i] as number),
      taxIncluded ? 0 : (memberTax[i] as number),
      feeParts[i] as number,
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
    receipt.tax - members.reduce((n, m) => n + m.tax, 0),
    receipt.service - carried(feeParts),
    receipt.tip - carried(tipParts),
  );
  const negativeMember = members.find((m) => m.items < 0 || m.total < 0)?.member_id ?? null;
  return {
    members,
    memberTax,
    lines: lineTaxes(inputs, plan),
    taxGroups: groupSummaries(inputs, plan),
    untypedTax: plan.untyped,
    unassigned,
    unassignedAmounts,
    receipt,
    negativeMember,
  };
}

/** Tax of each line for display: its group tax, plus a guide part of the untyped tax. */
function lineTaxes(inputs: ItemSplitInputs, plan: TaxPlan): ItemLineTax[] {
  const { items } = inputs;
  const rates = new Map(plan.groups.map((g) => [g.code, g.rate]));
  let untypedLines = items.map((i) => (i.tax_code === undefined ? Math.max(i.price, 0) : 0));
  if (!untypedLines.some((w) => w > 0)) untypedLines = items.map((i) => Math.max(i.price, 0));
  const guide =
    plan.untyped > 0 && untypedLines.some((w) => w > 0)
      ? allocate(plan.untyped, lineKeys(items.length), untypedLines)
      : items.map(() => 0);
  return items.map((item, index) => {
    const part = guide[index] as number;
    const lineTax = (plan.lineTax[index] as number) + part;
    const code = item.tax_code ?? null;
    return {
      item_id: item.item_id,
      index,
      tax_code: code,
      rate: code === null ? null : (rates.get(code) ?? null),
      price: item.price,
      coupon: item.coupon ?? 0,
      net: inputs.tax_included ? item.price - lineTax : item.price,
      tax: lineTax,
      gross: inputs.tax_included ? item.price : item.price + lineTax,
      tax_exact: part === 0,
    };
  });
}

/** One summary row for each tax group: line count, net, tax, gross. */
function groupSummaries(inputs: ItemSplitInputs, plan: TaxPlan): ItemTaxGroupSummary[] {
  return plan.groups.map((g) => {
    const lines = inputs.items.filter((i) => i.tax_code === g.code);
    const sum = Number(exactSum(lines.map((l) => l.price)));
    const total = inputs.tax_included ? sum : sum + g.amount;
    return {
      code: g.code,
      rate: g.rate,
      lines: lines.length,
      net: total - g.amount,
      tax: g.amount,
      total,
    };
  });
}

/** Net, tax, and total of a part from its total and its tax. */
function totals(total: number, tax: number): ItemTaxTotals {
  return { net: total - tax, tax, total };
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
 * tax (when not included), and tip each: allocate(amount, members, item subtotals s(m)). The
 * service follows its rule (section 3.16, I26): by s(m), in equal parts, or all to one member.
 * Ties go to the lowest member ID (D10, G5). Returns one line for each assignee, and one for the
 * member who pays the whole service.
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
  const memberTaxes = b.members.map((m, i) => totals(m.total, b.memberTax[i] as number));
  const memberTaxSum = b.memberTax.reduce((n, t) => n + t, 0);
  return {
    members: b.members,
    unassignedItemIds: b.unassigned.map((u) => u.itemId),
    unassigned: b.unassignedAmounts,
    receipt: b.receipt,
    assignmentIssue: assignmentIssueOf(b),
    saveError,
    memberTaxes: memberTaxes.map((t, i) => ({
      member_id: (b.members[i] as ItemMemberBreakdown).member_id,
      ...t,
    })),
    unassignedTax: totals(b.unassignedAmounts.total, inputs.tax - memberTaxSum),
    receiptTax: totals(b.receipt.total, inputs.tax),
    lines: b.lines,
    taxGroups: b.taxGroups,
    untypedTax: b.untypedTax,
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
