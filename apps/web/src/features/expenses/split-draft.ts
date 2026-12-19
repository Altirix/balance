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
import { amountToInputText } from '../../components/money';
import { formatScaled } from '../../components/money';
import { optionalMinor, parseAmountText, parseScaled } from './money-input';

/** One receipt line in the item editor; text fields hold what the person typed. */
export interface ItemLineDraft {
  id: string;
  name: string;
  price: string;
  assignees: string[];
  /** By member: 2 of 3 beers is 2; no entry is 1. Kept from a saved receipt, never reset. */
  weights?: Record<string, number>;
  /** Saved fields the form has no input for, kept as saved (04 3.11, 13.5). */
  quantity?: number;
  taxCode?: string;
  coupon?: number;
  position?: ReceiptLinePosition;
  /** Every place of a line read on several places of the receipt; `position` is the first. */
  positions?: ReceiptLinePosition[];
  /** Draft only: the lines of a reading combined into this one (scan/combine). */
  parts?: ItemLineDraft[];
  /** Draft only: split off a combined line, never combined again on its own. */
  apart?: boolean;
}

/** A receipt fee (delivery, service charge). Its place in the list is its stored identity. */
export interface FeeDraft {
  id: string;
  /** Empty: shown under the plain name ("Service charge"). */
  name: string;
  /** Empty or 0: left out on save. */
  amount: string;
  split: ServiceSplit;
}

export interface ItemsDraft {
  lines: ItemLineDraft[];
  discount: string;
  tax: string;
  taxIncluded: boolean;
  tip: string;
  /** Absent: by item value (04 Algorithms 3.16). */
  tipSplit?: ServiceSplit;
  discountSplit?: ServiceSplit;
  fees?: FeeDraft[];
  /** Kept as saved. */
  taxGroups?: ItemTaxGroup[];
  receiptPictures?: ReceiptPicture[];
}

/** Everything the split editor edits. Each method keeps its own inputs when the tab changes. */
export interface SplitDraft {
  method: SplitMethod;
  /** Members with a share (Equal, Exact, Percent, Weight). */
  included: string[];
  exact: Record<string, string>;
  percent: Record<string, string>;
  weight: Record<string, string>;
  items: ItemsDraft;
  /** A saved percent split opened as Shares (D50): while unchanged it saves as that split. */
  fromPercent?: Record<string, string>;
}

/** Tab order (D50): Shares are stored as `weight`; percent and item stay in the data model. */
export const EDITOR_METHODS: readonly SplitMethod[] = ['equal', 'weight', 'exact'];

/** `value` without its undefined fields, so a saved record keeps only what it had. */
function present<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, v] of Object.entries(value)) if (v !== undefined) Reflect.set(out, key, v);
  return out;
}

/** A list field, left out when empty. */
const nonEmpty = <L extends readonly unknown[]>(list: L | undefined) =>
  list === undefined || list.length === 0 ? undefined : list;

function keepsPercent(draft: SplitDraft): boolean {
  const from = draft.fromPercent;
  if (from === undefined || Object.keys(from).length !== draft.included.length) return false;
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

/** Default split: equal among the given members (D15). */
export function newSplitDraft(memberIds: readonly string[]): SplitDraft {
  return {
    method: 'equal',
    included: [...memberIds],
    exact: {},
    percent: {},
    weight: {},
    items: { lines: [], discount: '', tax: '', taxIncluded: false, tip: '' },
  };
}

export function newItemLine(name = ''): ItemLineDraft {
  return { id: newId(), name, price: '', assignees: [] };
}

/** The line to open once `id` is deleted: the one after, else the one before, else null. */
export function lineAfterDelete(lines: readonly ItemLineDraft[], id: string): string | null {
  const at = lines.findIndex((l) => l.id === id);
  if (at === -1) return null;
  return (lines[at + 1] ?? lines[at - 1])?.id ?? null;
}

export interface SplitContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  refund: boolean;
  currency: string;
  groupMemberIds: readonly string[];
  /** A scanned receipt: a line nobody has yet makes an open receipt (I21), not an error. */
  openReceipt?: boolean;
}

type FieldKind = 'money' | 'percent' | 'weight';

export interface SplitBalance {
  /** `pending` when there is nothing to compare yet. */
  kind: 'balanced' | 'short' | 'over' | 'pending';
  unit: 'money' | 'percent' | 'none';
  /** 0 or more: minor units, or basis points for percent. */
  gap: number;
}

/** How `sum` stands against `target`. */
export function gapBalance(target: number, sum: number) {
  const gap = target - sum;
  if (gap === 0) return { kind: 'balanced' as const, gap: 0 };
  return { kind: gap > 0 ? ('short' as const) : ('over' as const), gap: Math.abs(gap) };
}

/** A line's price in minor units (a negative price is a discount line), or null. */
export function linePrice(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

export interface ItemLineProblems {
  name: NameProblem | null;
  price: boolean;
}

/** A new item can be saved once both are fine. */
export function itemLineProblems(line: ItemLineDraft, currency: string): ItemLineProblems {
  return {
    name: nameProblem(line.name, MAX_ITEM_LABEL_LENGTH),
    price: linePrice(line, currency) === null,
  };
}

interface ItemFieldErrors {
  lines: Record<string, ItemLineProblems>;
  discount: boolean;
  tax: boolean;
  tip: boolean;
  fees: Record<string, { name: NameProblem | null; amount: boolean }>;
}

export interface SplitEvaluation {
  method: SplitMethod;
  /** Null when an input field is not valid. */
  split: Split | null;
  /** Null until the split is valid and the total is known. */
  shares: ShareLine[] | null;
  /** The first reason core gives for refusing the split. */
  error: SplitErrorCode | null;
  fieldErrors: Record<string, FieldKind>;
  balance: SplitBalance;
  preview: ItemSplitPreview | null;
  itemErrors: ItemFieldErrors;
  /** Item method: null when a price is not valid. */
  receiptTotal: number | null;
  /** An open receipt (I21): its shares are the payer lines until all is assigned. */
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
const BALANCED: SplitBalance = { kind: 'balanced', unit: 'none', gap: 0 };
/** Lets core check inputs that do not depend on the amount. */
const PROBE_TOTAL = 100;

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

export function splitErrorCode(error: unknown): SplitErrorCode {
  if (error instanceof SplitError) return error.code;
  throw error;
}

/** Percent and Shares fields: scaled numbers, an empty one is 0. */
const SCALED = {
  percent: { decimals: 2, max: 10_000, key: 'basis_points' },
  weight: { decimals: 3, max: 1_000_000_000, key: 'thousandths' },
} as const;

/** The participants for core, the fields that are not valid, and how far the inputs are off. */
function readParticipants(draft: SplitDraft, ctx: SplitContext) {
  const fieldErrors: Record<string, FieldKind> = {};
  const { method, included } = draft;
  if (method === 'exact') {
    const amounts = included.map((id) => {
      const parsed = parseAmountText(draft.exact[id] ?? '', ctx.currency, {
        allowZero: true,
        emptyIsZero: true,
      });
      if (!parsed.ok) fieldErrors[id] = 'money';
      return parsed.ok ? parsed.amount : 0;
    });
    const total = sumMinor(amounts, ctx.currency);
    const signed = (v: number) =>
      ctx.refund && v !== 0 ? negate(money(v, ctx.currency)).amount : v;
    const balance: SplitBalance =
      total === null
        ? PENDING
        : ctx.total === null
          ? { kind: 'pending', unit: 'money', gap: 0 }
          : { ...gapBalance(Math.abs(ctx.total), total), unit: 'money' };
    const participants = included.map((id, i) => ({
      member_id: MemberId.parse(id),
      amount: signed(amounts[i] ?? 0),
    }));
    return { participants, fieldErrors, balance };
  }
  if (method !== 'percent' && method !== 'weight') {
    const participants = included.map((id) => ({ member_id: MemberId.parse(id) }));
    return { participants, fieldErrors, balance: PENDING };
  }
  const { decimals, max, key } = SCALED[method];
  let total = 0;
  const participants = included.map((id) => {
    const text = draft[method][id] ?? '';
    const value = text.trim() === '' ? 0 : parseScaled(text, decimals, max);
    if (value === null) fieldErrors[id] = method;
    total += value ?? 0;
    return { member_id: MemberId.parse(id), [key]: value ?? 0 };
  });
  const balance: SplitBalance =
    method === 'percent' ? { ...gapBalance(10_000, total), unit: 'percent' } : PENDING;
  return { participants, fieldErrors, balance };
}

/** Core's shares; without an amount a split other than Exact is checked on a probe amount. */
function sharesOf(
  split: Split | null,
  draft: SplitDraft,
  ctx: SplitContext,
): { shares: ShareLine[] | null; error: SplitErrorCode | null } {
  if (split === null) {
    const error = draft.included.length === 0 ? 'NO_PARTICIPANTS' : 'SHARES_SUM_MISMATCH';
    return { shares: null, error };
  }
  const context = { memberIds: ctx.groupMemberIds };
  try {
    if (ctx.total !== null)
      return { shares: computeShares(ctx.total, split, context), error: null };
    if (draft.method !== 'exact') computeShares(PROBE_TOTAL, split, context);
    return { shares: null, error: null };
  } catch (e) {
    return { shares: null, error: splitErrorCode(e) };
  }
}

function evaluateMembersSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  // Same ratios, so the same shares to the cent (D50).
  if (draft.method === 'weight' && keepsPercent(draft)) {
    const kept = evaluateMembersSplit({ ...draft, method: 'percent', fromPercent: undefined }, ctx);
    return { ...kept, method: 'weight', balance: kept.error === null ? BALANCED : kept.balance };
  }
  const { method } = draft;
  const read = readParticipants(draft, ctx);
  const { fieldErrors } = read;
  const parsed = Split.safeParse({ method, inputs: { participants: read.participants } });
  const split = parsed.success ? parsed.data : null;
  const fieldsOk = Object.keys(fieldErrors).length === 0;
  const { shares, error } = fieldsOk ? sharesOf(split, draft, ctx) : { shares: null, error: null };
  // Equal and Shares have no total to reach: a split core takes is balanced.
  const balance =
    (method === 'equal' || method === 'weight') && error === null ? BALANCED : read.balance;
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
    valid: error === null && shares !== null && fieldsOk,
  };
}

/** The item split inputs for core, and which fields are not valid. */
function readItems(items: ItemsDraft, currency: string) {
  const optional = (text: string) => optionalMinor(text, currency);
  const discount = optional(items.discount);
  const tax = optional(items.tax);
  const tip = optional(items.tip);
  const feeList = items.fees ?? [];
  const feeAmounts = feeList.map((fee) => optional(fee.amount));
  const errors: ItemFieldErrors = {
    lines: Object.fromEntries(items.lines.map((l) => [l.id, itemLineProblems(l, currency)])),
    discount: discount === null,
    tax: tax === null,
    tip: tip === null,
    fees: Object.fromEntries(
      feeList.map((fee, i) => [
        fee.id,
        {
          name: fee.name.trim() === '' ? null : nameProblem(fee.name, MAX_ITEM_LABEL_LENGTH),
          amount: feeAmounts[i] === null,
        },
      ]),
    ),
  };
  const invalid =
    Object.values(errors.lines).some((e) => e.price) ||
    Object.values(errors.fees).some((e) => e.amount || e.name !== null) ||
    errors.discount ||
    errors.tax ||
    errors.tip;
  const fees = feeList.flatMap((fee, i) => {
    const amount = feeAmounts[i] ?? 0;
    const name = fee.name.trim();
    return amount > 0 ? [{ ...(name === '' ? {} : { name }), amount, split: fee.split }] : [];
  });
  const inputs = {
    items: items.lines.map((line) => ({
      item_id: ItemId.parse(line.id),
      price: linePrice(line, currency) ?? 0,
      ...present({
        quantity: line.quantity,
        tax_code: line.taxCode,
        coupon: line.coupon,
        position: line.position,
        positions: line.positions,
      }),
      assignees: line.assignees.map((id) => ({
        member_id: MemberId.parse(id),
        weight: line.weights?.[id] ?? 1,
      })),
    })),
    discount: discount ?? 0,
    tax: tax ?? 0,
    tax_included: items.taxIncluded,
    ...present({ tax_groups: nonEmpty(items.taxGroups), fees: nonEmpty(fees) }),
    tip: tip ?? 0,
    ...chargeSplitInput('tip', tip ?? 0, items.tipSplit),
    ...chargeSplitInput('discount', discount ?? 0, items.discountSplit),
    ...present({ receipt_pictures: nonEmpty(items.receiptPictures) }),
  };
  return { errors, invalid, inputs };
}

type ItemInputs = ReturnType<typeof readItems>['inputs'];
type Made = Pick<SplitEvaluation, 'split' | 'shares' | 'error' | 'open'>;

/** Core's item split and shares, or its error. */
function itemSharesOf(inputs: ItemInputs, total: number, ctx: SplitContext): Made {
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

/** The open receipt (I21) of these inputs, every receipt rule kept; null when all is assigned. */
function openReceiptOf(inputs: ItemInputs, total: number, ctx: SplitContext): Made | null {
  if (ctx.refund) return null;
  const parsed = Split.safeParse({ method: 'item', inputs });
  if (!parsed.success || parsed.data.method !== 'item') return null;
  const outcome = itemShareOutcome(total, parsed.data.inputs, { memberIds: ctx.groupMemberIds });
  if (outcome.kind !== 'open') return null;
  return { split: parsed.data, shares: [], error: outcome.receiptError, open: true };
}

function evaluateItemSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  const { lines } = draft.items;
  const read = readItems(draft.items, ctx.currency);
  const base = {
    method: 'item' as const,
    split: null,
    shares: null,
    fieldErrors: {},
    itemErrors: read.errors,
    balance: PENDING,
    preview: null,
    receiptTotal: null,
  };
  if (read.invalid) return { ...base, error: null, valid: false };
  let preview: ItemSplitPreview;
  try {
    preview = itemSplitPreview(read.inputs, { memberIds: ctx.groupMemberIds });
  } catch (e) {
    return { ...base, error: splitErrorCode(e), valid: false };
  }
  const receiptTotal = preview.receipt.total;
  const total = ctx.total ?? receiptTotal;
  const namesOk = lines.every((l) => nameProblem(l.name, MAX_ITEM_LABEL_LENGTH) === null);
  const open = ctx.openReceipt === true ? openReceiptOf(read.inputs, total, ctx) : null;
  if (open !== null) {
    return { ...base, ...open, preview, receiptTotal, valid: open.error === null && namesOk };
  }
  const saveError: SplitErrorCode | null = ctx.refund
    ? 'ITEM_REFUND_UNSUPPORTED'
    : lines.length === 0
      ? 'NO_ASSIGNED_ITEMS'
      : preview.saveError;
  const made =
    saveError === null
      ? itemSharesOf(read.inputs, total, ctx)
      : { split: null, shares: null, error: saveError };
  return {
    ...base,
    ...made,
    preview,
    receiptTotal,
    balance: { kind: made.error === null ? 'balanced' : 'pending', unit: 'money', gap: 0 },
    valid: made.error === null && made.shares !== null && namesOk,
  };
}

/**
 * Evaluate a split draft with core: shares from `computeShares`, the receipt breakdown from
 * `itemSplitPreview`. The item method takes the receipt total when `ctx.total` is null.
 */
export function evaluateSplit(draft: SplitDraft, ctx: SplitContext): SplitEvaluation {
  return draft.method === 'item' ? evaluateItemSplit(draft, ctx) : evaluateMembersSplit(draft, ctx);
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
  const empty = (values: Record<string, string>) =>
    ids.every((id) => (values[id] ?? '').trim() === '');
  const equal = (total: number, text: (part: number) => string) => {
    const parts = allocate(
      total,
      ids,
      ids.map(() => 1),
    );
    return Object.fromEntries(ids.map((id, i) => [id, text(parts[i] ?? 0)]));
  };
  if (method === 'exact' && empty(draft.exact) && ctx.total !== null) {
    next.exact = equal(Math.abs(ctx.total), (part) => amountToInputText(part, ctx.currency));
  }
  if (method === 'percent' && empty(draft.percent)) {
    next.percent = equal(10_000, (part) => formatScaled(part, 2));
  }
  if (method === 'weight' && empty(draft.weight)) {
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

/** "40.00" becomes "40", "33.30" becomes "33.3". */
function shortScaled(value: number, decimals: number): string {
  const text = formatScaled(value, decimals);
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

/** Rebuild a draft from a saved split and the labels of the saved expense items. */
export function draftFromSplit(
  split: Split,
  currency: string,
  labels: Readonly<Record<string, string>>,
): SplitDraft {
  const base = newSplitDraft([]);
  if (split.method === 'item')
    return { ...base, ...itemsFromSplit(split.inputs, currency, labels) };
  const byMember = <P extends { member_id: string }>(list: readonly P[], text: (p: P) => string) =>
    Object.fromEntries(list.map((p) => [p.member_id, text(p)]));
  const included = split.inputs.participants.map((p) => p.member_id);
  switch (split.method) {
    case 'equal':
      return { ...base, included };
    case 'exact':
      return {
        ...base,
        method: 'exact',
        included,
        exact: byMember(split.inputs.participants, (p) => amountToInputText(p.amount, currency)),
      };
    case 'percent': {
      // Opens as Shares with the same ratios (D50); saves as percent until it changes.
      const { participants } = split.inputs;
      const shares = byMember(participants, (p) => shortScaled(p.basis_points, 2));
      return {
        ...base,
        method: 'weight',
        included,
        percent: byMember(participants, (p) => formatScaled(p.basis_points, 2)),
        weight: shares,
        fromPercent: { ...shares },
      };
    }
    case 'weight':
      return {
        ...base,
        method: 'weight',
        included,
        weight: byMember(split.inputs.participants, (p) => formatScaled(p.thousandths, 3)),
      };
  }
}

function itemsFromSplit(
  inputs: Extract<Split, { method: 'item' }>['inputs'],
  currency: string,
  labels: Readonly<Record<string, string>>,
): Pick<SplitDraft, 'method' | 'included' | 'items'> {
  const optional = (n: number) => (n === 0 ? '' : amountToInputText(n, currency));
  const copies = <T extends object>(list: readonly T[] | undefined) =>
    nonEmpty(list)?.map((x) => ({ ...x }));
  return {
    method: 'item',
    // Everyone with a share: the members on a line, and a member who pays a whole fee.
    included: [...new Set(itemSplitMemberIds(inputs))],
    items: {
      lines: inputs.items.map((i) => ({
        id: i.item_id,
        name: labels[i.item_id] ?? '',
        price: amountToInputText(i.price, currency),
        assignees: i.assignees.map((a) => a.member_id),
        weights: Object.fromEntries(i.assignees.map((a) => [a.member_id, a.weight])),
        ...present({
          quantity: i.quantity,
          taxCode: i.tax_code,
          coupon: i.coupon,
          position: i.position,
          positions: i.positions === undefined ? undefined : [...i.positions],
        }),
      })),
      discount: optional(inputs.discount),
      tax: optional(inputs.tax),
      taxIncluded: inputs.tax_included,
      tip: optional(inputs.tip),
      ...present({
        tipSplit: inputs.tip_split === undefined ? undefined : { ...inputs.tip_split },
        discountSplit:
          inputs.discount_split === undefined ? undefined : { ...inputs.discount_split },
      }),
      fees: receiptFees(inputs).map((fee) => feeDraft(fee, currency)),
      ...present({
        taxGroups: copies(inputs.tax_groups),
        receiptPictures: copies(inputs.receipt_pictures),
      }),
    },
  };
}

/** A change asked for on the split card. */
export type SplitEdit =
  | { kind: 'method'; method: SplitMethod }
  | { kind: 'toggle'; ids: readonly string[] }
  | { kind: 'value'; field: 'exact' | 'weight'; id: string; text: string };

/** The props of the split card that read and change the split: its edits come back as a draft. */
export function splitPanel(
  split: SplitDraft,
  members: readonly { id: string }[],
  ctx: Pick<SplitContext, 'total' | 'currency'>,
  onChange: (split: SplitDraft) => void,
) {
  const order = members.map((m) => m.id);
  const apply = (edit: SplitEdit): SplitDraft => {
    switch (edit.kind) {
      case 'method':
        return selectMethod(split, edit.method, ctx);
      case 'toggle':
        return edit.ids.reduce((d, id) => toggleIncluded(d, id, order), split);
      case 'value':
        return { ...split, [edit.field]: { ...split[edit.field], [edit.id]: edit.text } };
    }
  };
  return {
    split,
    total: ctx.total,
    currency: ctx.currency,
    onEdit: (e: SplitEdit) => onChange(apply(e)),
  };
}
