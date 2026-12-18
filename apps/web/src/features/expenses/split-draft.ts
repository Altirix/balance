import {
  SplitError,
  allocate,
  computeShares,
  itemShareOutcome,
  itemSplitMemberIds,
  itemSplitPreview,
  money,
  negate,
  chargeSplitInput,
  receiptFees,
  sum,
  type ItemSplitPreview,
  type ShareLine,
  type SplitErrorCode,
} from '@balance/core';
import {
  ItemId,
  MAX_ITEM_LABEL_LENGTH,
  MemberId,
  Split,
  newId,
  type ItemTaxGroup,
  type ReceiptLinePosition,
  type ReceiptPicture,
  type ServiceSplit,
  type SplitMethod,
} from '@balance/schema';
import { nameProblem, type NameProblem } from '../../group/name-check';
import { amountToInputText } from './format';
import { formatScaled, parseAmountText, parseScaled } from './money-input';

/** One receipt line in the item editor. Text fields hold what the person typed. */
export interface ItemLineDraft {
  id: string;
  name: string;
  price: string;
  /** Members on the line. */
  assignees: string[];
  /**
   * Weight of a member on the line, by member ID (a member with 2 of 3 beers has 2). A member
   * with no entry has weight 1. Kept from a saved receipt, so an edit never resets them.
   */
  weights?: Record<string, number>;
  /** Display quantity of a saved receipt line. The form has no field for it and keeps it. */
  quantity?: number;
  /** Tax code of a saved receipt line. The form has no field for it and keeps it (04 3.11). */
  taxCode?: string;
  /** Coupon of a saved receipt line, display only. Kept as saved. */
  coupon?: number;
  /**
   * Where a saved receipt line was read on the kept receipt pictures (13.5). Display only. Kept
   * while the line exists, through edits of its name or price; a new line has none.
   */
  position?: ReceiptLinePosition;
  /**
   * Every place of a saved line read on several places of the receipt, in receipt order
   * (`position` is the first). Display only, kept like `position`.
   */
  positions?: ReceiptLinePosition[];
  /**
   * The lines of a reading combined into this one, one per place on the receipt (scan/combine).
   * Draft only: a save writes the place of each part.
   */
  parts?: ItemLineDraft[];
  /** A line split off a combined one: never combined again on its own. Draft only. */
  apart?: boolean;
}

/** One fee of a receipt as the form keeps it: a delivery fee, a service charge. */
export interface FeeDraft {
  /** Draft only: the stored fee has no ID, its place in the list is its identity. */
  id: string;
  /** Empty: shown under the plain name ("Service charge"). */
  name: string;
  /** Empty or 0: the fee is left out on save. */
  amount: string;
  /** How the fee is split (04 Algorithms 3.16). */
  split: ServiceSplit;
}

export interface ItemsDraft {
  lines: ItemLineDraft[];
  discount: string;
  tax: string;
  taxIncluded: boolean;
  tip: string;
  /** How the tip is split (04 Algorithms 3.16). Absent: by item value. */
  tipSplit?: ServiceSplit;
  /** How the receipt discount is split. Absent: by item value. */
  discountSplit?: ServiceSplit;
  /** The fees of the receipt (delivery, service charge), in order. Absent: none. */
  fees?: FeeDraft[];
  /** Tax groups of a saved receipt. The form has no field for them and keeps them as saved. */
  taxGroups?: ItemTaxGroup[];
  /** The kept receipt pictures of a saved receipt (13.5). Kept as saved. */
  receiptPictures?: ReceiptPicture[];
}

/** Everything the split editor edits. Each method keeps its own inputs when the tab changes. */
export interface SplitDraft {
  method: SplitMethod;
  /** Members who have a share (Equal, Exact, Percent, Weight). */
  included: string[];
  exact: Record<string, string>;
  percent: Record<string, string>;
  weight: Record<string, string>;
  items: ItemsDraft;
  /**
   * Set when a saved percent split opened as Shares (D50): the shares it opened with. While the
   * shares are still exactly these, the split saves as the same percent split.
   */
  fromPercent?: Record<string, string>;
}

/**
 * The methods the editors offer, in tab order (D50): Equal, Shares (stored as `weight`), Exact.
 * Percent and item stay in the data model. A saved item split adds its own tab.
 */
export const EDITOR_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact'];

/** A scaled number as short text: "40.00" becomes "40", "33.30" becomes "33.3". */
function shortScaled(value: number, decimals: number): string {
  const text = formatScaled(value, decimals);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/** True while a percent split opened as Shares has not been changed (D50). */
function keepsPercent(draft: SplitDraft): boolean {
  const from = draft.fromPercent;
  if (from === undefined) return false;
  const ids = Object.keys(from);
  if (ids.length !== draft.included.length) return false;
  return draft.included.every(
    (id) => from[id] !== undefined && (draft.weight[id] ?? '').trim() === from[id],
  );
}

/** A stored fee (or an old service charge) as the form keeps it, with a new draft ID. */
export function feeDraft(
  fee: { name?: string | undefined; amount: number; split: ServiceSplit },
  currency: string,
): FeeDraft {
  return {
    id: newId(),
    name: fee.name ?? '',
    amount: amountToInputText(fee.amount, currency),
    split: { ...fee.split },
  };
}

function emptyItems(): ItemsDraft {
  return { lines: [], discount: '', tax: '', taxIncluded: false, tip: '' };
}

/** Default split: equal among the given members (D15). */
export function newSplitDraft(memberIds: readonly string[]): SplitDraft {
  return {
    method: 'equal',
    included: [...memberIds],
    exact: {},
    percent: {},
    weight: {},
    items: emptyItems(),
  };
}

export function newItemLine(name = ''): ItemLineDraft {
  return { id: newId(), name, price: '', assignees: [] };
}

/**
 * The line to open once `id` is deleted, so a wide window can go on down the list without a trip
 * back to it: the one after, or the one before when the last goes. Null when none is left.
 */
export function lineAfterDelete(lines: readonly ItemLineDraft[], id: string): string | null {
  const at = lines.findIndex((l) => l.id === id);
  if (at === -1) return null;
  return (lines[at + 1] ?? lines[at - 1])?.id ?? null;
}

/** What the split needs to know about the expense. */
export interface SplitContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  refund: boolean;
  currency: string;
  /** Every member of the group. Core checks the split against this list. */
  groupMemberIds: readonly string[];
  /**
   * True for a scanned receipt: an item split with a line nobody has yet is an open receipt
   * (I21), saved for the members to assign later, instead of an error.
   */
  openReceipt?: boolean;
}

type FieldKind = 'money' | 'percent' | 'weight';

export interface SplitBalance {
  /** `pending` when there is nothing to compare yet. */
  kind: 'balanced' | 'short' | 'over' | 'pending';
  unit: 'money' | 'percent' | 'none';
  /** Size of the gap, always 0 or more: minor units, or basis points for percent. */
  gap: number;
}

/** Why a receipt line name is not accepted, or null. */
function itemNameProblem(name: string): NameProblem | null {
  return nameProblem(name, MAX_ITEM_LABEL_LENGTH);
}

/** What is wrong with one item line: its name, and whether its price does not read. */
export interface ItemLineProblems {
  name: NameProblem | null;
  price: boolean;
}

/** What is wrong with an item line; a new item can be saved once both are fine. */
export function itemLineProblems(line: ItemLineDraft, currency: string): ItemLineProblems {
  // A negative price is a discount line.
  const price = parseAmountText(line.price, currency, { allowNegative: true });
  return { name: itemNameProblem(line.name), price: !price.ok };
}

interface ItemFieldErrors {
  lines: Record<string, ItemLineProblems>;
  discount: boolean;
  tax: boolean;
  tip: boolean;
  /** By fee ID: the name is too long, or the amount does not read. */
  fees: Record<string, { name: NameProblem | null; amount: boolean }>;
}

export interface SplitEvaluation {
  method: SplitMethod;
  /** The split in schema form. Null when an input field is not valid. */
  split: Split | null;
  /** Shares from core `computeShares`. Null until the split is valid and the total is known. */
  shares: ShareLine[] | null;
  /** First reason that core gives for refusing the split, or null. */
  error: SplitErrorCode | null;
  fieldErrors: Record<string, FieldKind>;
  balance: SplitBalance;
  /** Item method: live breakdown. */
  preview: ItemSplitPreview | null;
  itemErrors: ItemFieldErrors;
  /** Item method: the total of the receipt, or null when a price is not valid. */
  receiptTotal: number | null;
  /** Item method: an open receipt (I21). Its shares are the payer lines until all is assigned. */
  open?: true;
  valid: boolean;
}

const NO_ITEM_ERRORS: ItemFieldErrors = {
  lines: {},
  discount: false,
  tax: false,
  tip: false,
  fees: {},
};
const PENDING: SplitBalance = { kind: 'pending', unit: 'none', gap: 0 };
/** Placeholder total that lets core check inputs that do not depend on the amount. */
const PROBE_TOTAL = 100;

function moneyBalance(total: number | null, shareSum: number): SplitBalance {
  if (total === null) return { kind: 'pending', unit: 'money', gap: 0 };
  const gap = Math.abs(total) - shareSum;
  if (gap === 0) return { kind: 'balanced', unit: 'money', gap: 0 };
  return { kind: gap > 0 ? 'short' : 'over', unit: 'money', gap: Math.abs(gap) };
}

/** The sum of minor amounts, or null when core refuses one of them. */
export function sumMinor(values: readonly number[], currency: string): number | null {
  try {
    return sum(
      values.map((v) => money(v, currency)),
      currency,
    ).amount;
  } catch {
    return null;
  }
}

/** The error code of a thrown value, or rethrow when it is not a split error. */
export function splitErrorCode(error: unknown): SplitErrorCode {
  if (error instanceof SplitError) return error.code;
  throw error;
}

function signed(value: number, refund: boolean, currency: string): number {
  if (!refund || value === 0) return value;
  return negate(money(value, currency)).amount;
}

type MembersMethod = Exclude<SplitDraft['method'], 'item'>;

/** The participants for core, the fields that are not valid, and how far the inputs are off. */
interface ReadParticipants {
  participants: Record<string, unknown>[];
  fieldErrors: Record<string, FieldKind>;
  balance: SplitBalance;
}

function readParticipants(draft: SplitDraft, ctx: SplitContext): ReadParticipants {
  switch (draft.method as MembersMethod) {
    case 'exact':
      return exactParticipants(draft, ctx);
    case 'percent':
      return percentParticipants(draft);
    case 'weight':
      return weightParticipants(draft);
    default:
      return {
        participants: draft.included.map((id) => ({ member_id: MemberId.parse(id) })),
        fieldErrors: {},
        balance: PENDING,
      };
  }
}

function exactParticipants(draft: SplitDraft, ctx: SplitContext): ReadParticipants {
  const fieldErrors: Record<string, FieldKind> = {};
  const amounts: number[] = [];
  const participants = draft.included.map((id) => {
    const parsed = parseAmountText(draft.exact[id] ?? '', ctx.currency, {
      allowZero: true,
      emptyIsZero: true,
    });
    if (!parsed.ok) fieldErrors[id] = 'money';
    const amount = parsed.ok ? parsed.amount : 0;
    amounts.push(amount);
    return { member_id: MemberId.parse(id), amount: signed(amount, ctx.refund, ctx.currency) };
  });
  const total = sumMinor(amounts, ctx.currency);
  return {
    participants,
    fieldErrors,
    balance: total === null ? PENDING : moneyBalance(ctx.total, total),
  };
}

function percentParticipants(draft: SplitDraft): ReadParticipants {
  const fieldErrors: Record<string, FieldKind> = {};
  let total = 0;
  const participants = draft.included.map((id) => {
    const text = draft.percent[id] ?? '';
    const bp = text.trim() === '' ? 0 : parseScaled(text, 2, 10_000);
    if (bp === null) fieldErrors[id] = 'percent';
    total += bp ?? 0;
    return { member_id: MemberId.parse(id), basis_points: bp ?? 0 };
  });
  const gap = 10_000 - total;
  const balance: SplitBalance =
    gap === 0
      ? { kind: 'balanced', unit: 'percent', gap: 0 }
      : { kind: gap > 0 ? 'short' : 'over', unit: 'percent', gap: Math.abs(gap) };
  return { participants, fieldErrors, balance };
}

function weightParticipants(draft: SplitDraft): ReadParticipants {
  const fieldErrors: Record<string, FieldKind> = {};
  const participants = draft.included.map((id) => {
    const text = draft.weight[id] ?? '';
    const thousandths = text.trim() === '' ? 0 : parseScaled(text, 3, 1_000_000_000);
    if (thousandths === null) fieldErrors[id] = 'weight';
    return { member_id: MemberId.parse(id), thousandths: thousandths ?? 0 };
  });
  return { participants, fieldErrors, balance: PENDING };
}

/**
 * Core's shares of a valid split, or its error. Without an amount, a split other than Exact is
 * checked with a probe amount and gives no shares.
 */
function sharesOf(
  split: Split | null,
  includedCount: number,
  method: SplitDraft['method'],
  ctx: SplitContext,
): { shares: ShareLine[] | null; error: SplitErrorCode | null } {
  if (split === null) {
    return { shares: null, error: includedCount === 0 ? 'NO_PARTICIPANTS' : 'SHARES_SUM_MISMATCH' };
  }
  const context = { memberIds: ctx.groupMemberIds };
  try {
    if (ctx.total !== null)
      return { shares: computeShares(ctx.total, split, context), error: null };
    if (method !== 'exact') computeShares(PROBE_TOTAL, split, context);
    return { shares: null, error: null };
  } catch (e) {
    return { shares: null, error: splitErrorCode(e) };
  }
}

function evaluateMembersSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  // An unchanged percent split shown as Shares saves as the percent split it was (D50). The
  // ratios are the same, so the shares are the same to the cent.
  if (draft.method === 'weight' && keepsPercent(draft)) {
    const kept = evaluateMembersSplit({ ...draft, method: 'percent', fromPercent: undefined }, ctx);
    return {
      ...kept,
      method: 'weight',
      balance: kept.error === null ? { kind: 'balanced', unit: 'none', gap: 0 } : kept.balance,
    };
  }
  const { method, included } = draft;
  const read = readParticipants(draft, ctx);
  const { fieldErrors } = read;
  const parsedSplit = Split.safeParse({ method, inputs: { participants: read.participants } });
  const split = parsedSplit.success ? parsedSplit.data : null;
  const { shares, error } =
    Object.keys(fieldErrors).length === 0
      ? sharesOf(split, included.length, method, ctx)
      : { shares: null, error: null };
  // Equal and Shares have no total to reach: a split core takes is balanced.
  const balance: SplitBalance =
    (method === 'equal' || method === 'weight') && error === null
      ? { kind: 'balanced', unit: 'none', gap: 0 }
      : read.balance;
  return {
    method,
    split,
    shares,
    error,
    fieldErrors,
    balance,
    preview: null,
    itemErrors: NO_ITEM_ERRORS,
    receiptTotal: null,
    valid: error === null && shares !== null && Object.keys(fieldErrors).length === 0,
  };
}

function optionalAmount(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}

/** Prices of the lines, the optional amounts, and which fields are not valid. */
function readItemFields(draft: SplitDraft, currency: string) {
  const itemErrors: ItemFieldErrors = { ...NO_ITEM_ERRORS, lines: {}, fees: {} };
  const prices: Record<string, number> = {};
  for (const line of draft.items.lines) {
    // A negative price is a discount line.
    const price = parseAmountText(line.price, currency, { allowNegative: true });
    if (price.ok) prices[line.id] = price.amount;
    itemErrors.lines[line.id] = itemLineProblems(line, currency);
  }
  const amounts = {
    discount: optionalAmount(draft.items.discount, currency),
    tax: optionalAmount(draft.items.tax, currency),
    tip: optionalAmount(draft.items.tip, currency),
    fees: (draft.items.fees ?? []).map((fee) => optionalAmount(fee.amount, currency)),
  };
  itemErrors.discount = amounts.discount === null;
  itemErrors.tax = amounts.tax === null;
  itemErrors.tip = amounts.tip === null;
  (draft.items.fees ?? []).forEach((fee, i) => {
    const name = fee.name.trim() === '' ? null : itemNameProblem(fee.name);
    itemErrors.fees[fee.id] = { name, amount: amounts.fees[i] === null };
  });
  const invalid =
    Object.values(itemErrors.lines).some((e) => e.price) ||
    Object.values(itemErrors.fees).some((e) => e.amount || e.name !== null) ||
    itemErrors.discount ||
    itemErrors.tax ||
    itemErrors.tip;
  return { itemErrors, prices, amounts, invalid };
}

type ItemAmounts = ReturnType<typeof readItemFields>['amounts'];

/** The item split inputs for core. */
function itemInputsOf(draft: SplitDraft, prices: Record<string, number>, amounts: ItemAmounts) {
  const { items } = draft;
  const fees = (items.fees ?? []).flatMap((fee, i) => {
    const amount = amounts.fees[i] ?? 0;
    const name = fee.name.trim();
    return amount > 0 ? [{ ...(name === '' ? {} : { name }), amount, split: fee.split }] : [];
  });
  return {
    items: items.lines.map((line) => ({
      item_id: ItemId.parse(line.id),
      price: prices[line.id] ?? 0,
      ...(line.quantity === undefined ? {} : { quantity: line.quantity }),
      ...(line.taxCode === undefined ? {} : { tax_code: line.taxCode }),
      ...(line.coupon === undefined ? {} : { coupon: line.coupon }),
      ...(line.position === undefined ? {} : { position: line.position }),
      ...(line.positions === undefined ? {} : { positions: line.positions }),
      assignees: line.assignees.map((id) => ({
        member_id: MemberId.parse(id),
        weight: line.weights?.[id] ?? 1,
      })),
    })),
    discount: amounts.discount ?? 0,
    tax: amounts.tax ?? 0,
    tax_included: items.taxIncluded,
    ...(items.taxGroups === undefined || items.taxGroups.length === 0
      ? {}
      : { tax_groups: items.taxGroups }),
    ...(fees.length === 0 ? {} : { fees }),
    tip: amounts.tip ?? 0,
    ...chargeSplitInput('tip', amounts.tip ?? 0, items.tipSplit),
    ...chargeSplitInput('discount', amounts.discount ?? 0, items.discountSplit),
    ...(items.receiptPictures === undefined || items.receiptPictures.length === 0
      ? {}
      : { receipt_pictures: items.receiptPictures }),
  };
}

/** Why the item split cannot be saved yet, before core computes the shares. */
function itemSaveError(
  preview: ItemSplitPreview,
  lineCount: number,
  ctx: SplitContext,
): SplitErrorCode | null {
  if (ctx.refund) return 'ITEM_REFUND_UNSUPPORTED';
  if (lineCount === 0) return 'NO_ASSIGNED_ITEMS';
  return preview.saveError;
}

/** Core's item split and shares, or its error. */
function itemShares(
  inputs: ReturnType<typeof itemInputsOf>,
  total: number,
  ctx: SplitContext,
): { split: Split | null; shares: ShareLine[] | null; error: SplitErrorCode | null } {
  const parsed = Split.safeParse({ method: 'item', inputs });
  const split = parsed.success ? parsed.data : null;
  if (split === null) return { split, shares: null, error: null };
  try {
    return {
      split,
      shares: computeShares(total, split, { memberIds: ctx.groupMemberIds }),
      error: null,
    };
  } catch (e) {
    return { split, shares: null, error: splitErrorCode(e) };
  }
}

/**
 * The open receipt (I21) of these inputs: lines nobody has yet, and every receipt rule kept. Null
 * when every line has a member, so the split counts as usual.
 */
function openReceiptOf(
  inputs: ReturnType<typeof itemInputsOf>,
  total: number,
  ctx: SplitContext,
): Pick<SplitEvaluation, 'split' | 'shares' | 'error' | 'open'> | null {
  if (ctx.refund) return null;
  const parsed = Split.safeParse({ method: 'item', inputs });
  if (!parsed.success || parsed.data.method !== 'item') return null;
  const outcome = itemShareOutcome(total, parsed.data.inputs, { memberIds: ctx.groupMemberIds });
  if (outcome.kind !== 'open') return null;
  return { split: parsed.data, shares: [], error: outcome.receiptError, open: true };
}

function evaluateItemSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  const { lines } = draft.items;
  const fields = readItemFields(draft, ctx.currency);
  const base = {
    method: 'item' as const,
    split: null,
    shares: null,
    fieldErrors: {},
    itemErrors: fields.itemErrors,
    balance: PENDING,
    preview: null,
    receiptTotal: null,
  };
  if (fields.invalid) return { ...base, error: null, valid: false };

  const inputs = itemInputsOf(draft, fields.prices, fields.amounts);
  let preview: ItemSplitPreview;
  try {
    preview = itemSplitPreview(inputs, { memberIds: ctx.groupMemberIds });
  } catch (e) {
    return { ...base, error: splitErrorCode(e), valid: false };
  }
  const receiptTotal = preview.receipt.total;
  const namesOk = lines.every((l) => itemNameProblem(l.name) === null);
  const open =
    ctx.openReceipt === true ? openReceiptOf(inputs, ctx.total ?? receiptTotal, ctx) : null;
  if (open !== null) {
    return { ...base, ...open, preview, receiptTotal, valid: open.error === null && namesOk };
  }
  const saveError = itemSaveError(preview, lines.length, ctx);
  const made =
    saveError === null
      ? itemShares(inputs, ctx.total ?? receiptTotal, ctx)
      : { split: null, shares: null, error: saveError };
  return {
    ...base,
    ...made,
    preview,
    receiptTotal,
    balance:
      made.error === null
        ? { kind: 'balanced', unit: 'money', gap: 0 }
        : { ...PENDING, unit: 'money' },
    valid: made.error === null && made.shares !== null && namesOk,
  };
}

/**
 * Evaluate a split draft with core. Everything that is money comes from core:
 * shares from `computeShares`, the receipt breakdown from `itemSplitPreview`.
 * The item method takes the receipt total when `ctx.total` is null.
 */
export function evaluateSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  return draft.method === 'item' ? evaluateItemSplit(draft, ctx) : evaluateMembersSplit(draft, ctx);
}

function allEmpty(values: Record<string, string>, ids: readonly string[]): boolean {
  return ids.every((id) => (values[id] ?? '').trim() === '');
}

/**
 * Change the method tab. A method with no input yet starts from an equal split of the included
 * members, so the first view is already balanced.
 */
export function selectMethod(
  draft: SplitDraft,
  method: SplitMethod,
  ctx: Pick<SplitContext, 'total' | 'currency'>,
): SplitDraft {
  const next: SplitDraft = { ...draft, method };
  const ids = draft.included;
  if (ids.length === 0) return next;
  const ones = ids.map(() => 1);
  if (method === 'exact' && allEmpty(draft.exact, ids) && ctx.total !== null) {
    const parts = allocate(Math.abs(ctx.total), ids, ones);
    next.exact = Object.fromEntries(
      ids.map((id, i) => [id, amountToInputText(parts[i] ?? 0, ctx.currency)]),
    );
  }
  if (method === 'percent' && allEmpty(draft.percent, ids)) {
    const parts = allocate(10_000, ids, ones);
    next.percent = Object.fromEntries(ids.map((id, i) => [id, formatScaled(parts[i] ?? 0, 2)]));
  }
  if (method === 'weight' && allEmpty(draft.weight, ids)) {
    next.weight = Object.fromEntries(ids.map((id) => [id, '1']));
  }
  return next;
}

/** Tick or untick a member. A member who joins a weight split starts with weight 1. */
export function toggleIncluded(draft: SplitDraft, memberId: string, order: readonly string[]) {
  const has = draft.included.includes(memberId);
  const included = has
    ? draft.included.filter((id) => id !== memberId)
    : order.filter((id) => id === memberId || draft.included.includes(id));
  const weight =
    !has && (draft.weight[memberId] ?? '').trim() === ''
      ? { ...draft.weight, [memberId]: '1' }
      : draft.weight;
  return { ...draft, included, weight };
}

/** Rebuild a draft from a saved split and the labels of the saved expense items. */
export function draftFromSplit(
  split: Split,
  currency: string,
  labels: Readonly<Record<string, string>>,
): SplitDraft {
  const base = newSplitDraft([]);
  switch (split.method) {
    case 'equal':
      return { ...base, included: split.inputs.participants.map((p) => p.member_id) };
    case 'exact':
      return {
        ...base,
        method: 'exact',
        included: split.inputs.participants.map((p) => p.member_id),
        exact: Object.fromEntries(
          split.inputs.participants.map((p) => [
            p.member_id,
            amountToInputText(p.amount, currency),
          ]),
        ),
      };
    case 'percent': {
      // Opens as Shares with the same ratios (D50); saves as percent until it changes.
      const shares = Object.fromEntries(
        split.inputs.participants.map((p) => [p.member_id, shortScaled(p.basis_points, 2)]),
      );
      return {
        ...base,
        method: 'weight',
        included: split.inputs.participants.map((p) => p.member_id),
        percent: Object.fromEntries(
          split.inputs.participants.map((p) => [p.member_id, formatScaled(p.basis_points, 2)]),
        ),
        weight: shares,
        fromPercent: { ...shares },
      };
    }
    case 'weight':
      return {
        ...base,
        method: 'weight',
        included: split.inputs.participants.map((p) => p.member_id),
        weight: Object.fromEntries(
          split.inputs.participants.map((p) => [p.member_id, formatScaled(p.thousandths, 3)]),
        ),
      };
    case 'item': {
      const {
        items,
        discount,
        tax,
        tax_included: taxIncluded,
        tip,
        tax_groups: taxGroups,
        receipt_pictures: receiptPictures,
      } = split.inputs;
      const optional = (n: number) => (n === 0 ? '' : amountToInputText(n, currency));
      return {
        ...base,
        method: 'item',
        // Everyone with a share: the members on a line, and a member who pays a whole fee.
        included: [...new Set(itemSplitMemberIds(split.inputs))],
        items: {
          lines: items.map((i) => ({
            id: i.item_id,
            name: labels[i.item_id] ?? '',
            price: amountToInputText(i.price, currency),
            assignees: i.assignees.map((a) => a.member_id),
            weights: Object.fromEntries(i.assignees.map((a) => [a.member_id, a.weight])),
            ...(i.quantity === undefined ? {} : { quantity: i.quantity }),
            ...(i.tax_code === undefined ? {} : { taxCode: i.tax_code }),
            ...(i.coupon === undefined ? {} : { coupon: i.coupon }),
            ...(i.position === undefined ? {} : { position: i.position }),
            ...(i.positions === undefined ? {} : { positions: [...i.positions] }),
          })),
          discount: optional(discount),
          tax: optional(tax),
          taxIncluded,
          tip: optional(tip),
          ...(split.inputs.tip_split === undefined
            ? {}
            : { tipSplit: { ...split.inputs.tip_split } }),
          ...(split.inputs.discount_split === undefined
            ? {}
            : { discountSplit: { ...split.inputs.discount_split } }),
          fees: receiptFees(split.inputs).map((fee) => feeDraft(fee, currency)),
          ...(taxGroups === undefined || taxGroups.length === 0
            ? {}
            : { taxGroups: taxGroups.map((g) => ({ ...g })) }),
          ...(receiptPictures === undefined || receiptPictures.length === 0
            ? {}
            : { receiptPictures: receiptPictures.map((p) => ({ ...p })) }),
        },
      };
    }
  }
}
