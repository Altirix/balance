import {
  SplitError,
  allocate,
  computeShares,
  itemSplitMemberIds,
  itemSplitPreview,
  money,
  negate,
  serviceSplitInput,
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
}

export interface ItemsDraft {
  lines: ItemLineDraft[];
  discount: string;
  tax: string;
  taxIncluded: boolean;
  tip: string;
  /** Service charge. Empty is 0. Optional so older drafts stay valid. */
  service?: string;
  /** How the service charge is split (04 Algorithms 3.16). Absent: in proportion to the items. */
  serviceSplit?: ServiceSplit;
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

export function emptyItems(): ItemsDraft {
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

/** What the split needs to know about the expense. */
export interface SplitContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  refund: boolean;
  currency: string;
  /** Every member of the group. Core checks the split against this list. */
  groupMemberIds: readonly string[];
}

export type FieldKind = 'money' | 'percent' | 'weight';

export interface SplitBalance {
  /** `pending` when there is nothing to compare yet. */
  kind: 'balanced' | 'short' | 'over' | 'pending';
  unit: 'money' | 'percent' | 'none';
  /** Size of the gap, always 0 or more: minor units, or basis points for percent. */
  gap: number;
}

/** Why a receipt line name is not accepted, or null. */
export function itemNameProblem(name: string): NameProblem | null {
  return nameProblem(name, MAX_ITEM_LABEL_LENGTH);
}

export interface ItemFieldErrors {
  lines: Record<string, { name: NameProblem | null; price: boolean }>;
  discount: boolean;
  tax: boolean;
  tip: boolean;
  service?: boolean;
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
  valid: boolean;
}

const NO_ITEM_ERRORS: ItemFieldErrors = { lines: {}, discount: false, tax: false, tip: false };
const PENDING: SplitBalance = { kind: 'pending', unit: 'none', gap: 0 };
/** Placeholder total that lets core check inputs that do not depend on the amount. */
const PROBE_TOTAL = 100;

function moneyBalance(total: number | null, shareSum: number): SplitBalance {
  if (total === null) return { kind: 'pending', unit: 'money', gap: 0 };
  const gap = Math.abs(total) - shareSum;
  if (gap === 0) return { kind: 'balanced', unit: 'money', gap: 0 };
  return { kind: gap > 0 ? 'short' : 'over', unit: 'money', gap: Math.abs(gap) };
}

function sumMinor(values: readonly number[], currency: string): number | null {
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
function codeOf(error: unknown): SplitErrorCode {
  if (error instanceof SplitError) return error.code;
  throw error;
}

function signed(value: number, refund: boolean, currency: string): number {
  if (!refund || value === 0) return value;
  return negate(money(value, currency)).amount;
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
  const fieldErrors: Record<string, FieldKind> = {};
  let balance: SplitBalance = PENDING;
  let participants: Record<string, unknown>[];

  switch (method) {
    case 'exact': {
      const amounts: number[] = [];
      participants = included.map((id) => {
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
      balance = total === null ? PENDING : moneyBalance(ctx.total, total);
      break;
    }
    case 'percent': {
      let total = 0;
      participants = included.map((id) => {
        const text = draft.percent[id] ?? '';
        const bp = text.trim() === '' ? 0 : parseScaled(text, 2, 10_000);
        if (bp === null) fieldErrors[id] = 'percent';
        total += bp ?? 0;
        return { member_id: MemberId.parse(id), basis_points: bp ?? 0 };
      });
      const gap = 10_000 - total;
      balance =
        gap === 0
          ? { kind: 'balanced', unit: 'percent', gap: 0 }
          : { kind: gap > 0 ? 'short' : 'over', unit: 'percent', gap: Math.abs(gap) };
      break;
    }
    case 'weight': {
      participants = included.map((id) => {
        const text = draft.weight[id] ?? '';
        const thousandths = text.trim() === '' ? 0 : parseScaled(text, 3, 1_000_000_000);
        if (thousandths === null) fieldErrors[id] = 'weight';
        return { member_id: MemberId.parse(id), thousandths: thousandths ?? 0 };
      });
      break;
    }
    default: {
      participants = included.map((id) => ({ member_id: MemberId.parse(id) }));
      break;
    }
  }

  const parsedSplit = Split.safeParse({ method, inputs: { participants } });
  const split = parsedSplit.success ? parsedSplit.data : null;
  let shares: ShareLine[] | null = null;
  let error: SplitErrorCode | null = null;

  if (Object.keys(fieldErrors).length === 0) {
    if (split === null) {
      error = included.length === 0 ? 'NO_PARTICIPANTS' : 'SHARES_SUM_MISMATCH';
    } else {
      const context = { memberIds: ctx.groupMemberIds };
      try {
        if (ctx.total !== null) shares = computeShares(ctx.total, split, context);
        else if (method !== 'exact') computeShares(PROBE_TOTAL, split, context);
      } catch (e) {
        error = codeOf(e);
      }
    }
  }
  if (method === 'equal' && error === null) {
    balance = { kind: 'balanced', unit: 'none', gap: 0 };
  }
  if (method === 'weight' && error === null) {
    balance = { kind: 'balanced', unit: 'none', gap: 0 };
  }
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

function evaluateItemSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  const { lines, taxIncluded } = draft.items;
  const itemErrors: ItemFieldErrors = { lines: {}, discount: false, tax: false, tip: false };
  const prices: Record<string, number> = {};
  for (const line of lines) {
    // A negative price is a discount line.
    const price = parseAmountText(line.price, ctx.currency, { allowNegative: true });
    if (price.ok) prices[line.id] = price.amount;
    itemErrors.lines[line.id] = {
      name: itemNameProblem(line.name),
      price: !price.ok,
    };
  }
  const discount = optionalAmount(draft.items.discount, ctx.currency);
  const tax = optionalAmount(draft.items.tax, ctx.currency);
  const tip = optionalAmount(draft.items.tip, ctx.currency);
  const service = optionalAmount(draft.items.service ?? '', ctx.currency);
  itemErrors.discount = discount === null;
  itemErrors.tax = tax === null;
  itemErrors.tip = tip === null;
  itemErrors.service = service === null;

  const base = {
    method: 'item' as const,
    split: null,
    shares: null,
    fieldErrors: {},
    itemErrors,
    balance: PENDING,
    preview: null,
    receiptTotal: null,
  };
  const fieldInvalid =
    Object.values(itemErrors.lines).some((e) => e.price) ||
    itemErrors.discount ||
    itemErrors.tax ||
    itemErrors.tip ||
    itemErrors.service === true;
  if (fieldInvalid) return { ...base, error: null, valid: false };

  const inputs = {
    items: lines.map((line) => ({
      item_id: ItemId.parse(line.id),
      price: prices[line.id] ?? 0,
      ...(line.quantity === undefined ? {} : { quantity: line.quantity }),
      ...(line.taxCode === undefined ? {} : { tax_code: line.taxCode }),
      ...(line.coupon === undefined ? {} : { coupon: line.coupon }),
      ...(line.position === undefined ? {} : { position: line.position }),
      assignees: line.assignees.map((id) => ({
        member_id: MemberId.parse(id),
        weight: line.weights?.[id] ?? 1,
      })),
    })),
    discount: discount ?? 0,
    tax: tax ?? 0,
    tax_included: taxIncluded,
    ...(draft.items.taxGroups === undefined || draft.items.taxGroups.length === 0
      ? {}
      : { tax_groups: draft.items.taxGroups }),
    ...((service ?? 0) > 0 ? { service: service ?? 0 } : {}),
    ...serviceSplitInput(service ?? 0, draft.items.serviceSplit),
    tip: tip ?? 0,
    ...(draft.items.receiptPictures === undefined || draft.items.receiptPictures.length === 0
      ? {}
      : { receipt_pictures: draft.items.receiptPictures }),
  };

  let preview: ItemSplitPreview;
  try {
    preview = itemSplitPreview(inputs, { memberIds: ctx.groupMemberIds });
  } catch (e) {
    return { ...base, error: codeOf(e), valid: false };
  }
  const receiptTotal = preview.receipt.total;
  let error: SplitErrorCode | null = preview.saveError;
  if (ctx.refund) error = 'ITEM_REFUND_UNSUPPORTED';
  else if (lines.length === 0) error = 'NO_ASSIGNED_ITEMS';

  let shares: ShareLine[] | null = null;
  let split: Split | null = null;
  const namesOk = lines.every((l) => itemNameProblem(l.name) === null);
  if (error === null) {
    const parsed = Split.safeParse({ method: 'item', inputs });
    split = parsed.success ? parsed.data : null;
    const total = ctx.total ?? receiptTotal;
    if (split !== null) {
      try {
        shares = computeShares(total, split, { memberIds: ctx.groupMemberIds });
      } catch (e) {
        error = codeOf(e);
      }
    }
  }
  return {
    ...base,
    split,
    shares,
    error,
    preview,
    receiptTotal,
    balance:
      error === null ? { kind: 'balanced', unit: 'money', gap: 0 } : { ...PENDING, unit: 'money' },
    valid: error === null && shares !== null && namesOk,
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
        service,
        service_split: serviceSplit,
        tax_groups: taxGroups,
        receipt_pictures: receiptPictures,
      } = split.inputs;
      const optional = (n: number) => (n === 0 ? '' : amountToInputText(n, currency));
      return {
        ...base,
        method: 'item',
        // Everyone with a share: the members on a line, and the member who pays the whole service.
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
          })),
          discount: optional(discount),
          tax: optional(tax),
          taxIncluded,
          tip: optional(tip),
          service: optional(service ?? 0),
          ...(serviceSplit === undefined ? {} : { serviceSplit: { ...serviceSplit } }),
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
