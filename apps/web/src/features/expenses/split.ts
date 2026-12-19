import {
  allocate,
  chargeSplitInput,
  computeShares,
  currencyExponent,
  itemShareOutcome,
  itemSplitMemberIds,
  itemSplitPreview,
  type ItemSplitPreview,
  money,
  MoneyError,
  negate,
  parseMoney,
  type PresetRecord,
  type ProjectionState,
  receiptFees,
  type ShareLine,
  SPLIT_SERVICE_DEFAULT,
  SplitError,
  type SplitErrorCode,
  sum,
} from '@balance/core';
import {
  amountToInputText,
  cleanAmountText,
  formatAmount,
  formatScaled,
} from '../../components/money';
import {
  ItemId,
  type ItemTaxGroup,
  MAX_ITEM_LABEL_LENGTH,
  MAX_RECEIPT_FEES,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_TAX_GROUPS,
  MemberId,
  newId,
  type ReceiptLinePosition,
  type ReceiptPicture,
  ServiceSplit,
  ServiceSplitMode,
  Split,
  type SplitMethod,
} from '@balance/schema';
import { nameProblem, type NameProblem } from '../../group/name-check';
import { inactiveOnDate, type MemberOption } from './data';
import { sharesText, totalShares } from '../../components/form/split-card-model';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';

/** Why an amount field is not valid. */
export type AmountError = 'empty' | 'invalid' | 'negative' | 'zero' | 'range' | 'precision';

export type AmountResult =
  { ok: true; amount: number } | { ok: false; error: AmountError; digits: number };

function canonicalAmountText(text: string): string {
  let out = text;
  if (out.startsWith('.')) out = `0${out}`;
  if (out.endsWith('.')) out = out.slice(0, -1);
  return out;
}

/** Parse a money field with core `parseMoney` (never a float) into minor units. */
export function parseAmountText(
  raw: string,
  currency: string,
  options: { allowZero?: boolean; emptyIsZero?: boolean; allowNegative?: boolean } = {},
): AmountResult {
  const digits = currencyExponent(currency);
  const text = raw.trim();
  if (text === '') {
    return options.emptyIsZero ? { ok: true, amount: 0 } : { ok: false, error: 'empty', digits };
  }
  const negative = text.startsWith('-');
  if (negative && options.allowNegative !== true) return { ok: false, error: 'negative', digits };
  try {
    const parsed = parseMoney(canonicalAmountText(negative ? text.slice(1) : text), currency);
    if (parsed.amount === 0 && options.allowZero !== true) {
      return { ok: false, error: 'zero', digits };
    }
    return { ok: true, amount: negative && parsed.amount !== 0 ? -parsed.amount : parsed.amount };
  } catch (error) {
    if (error instanceof MoneyError) {
      if (error.code === 'MONEY_TOO_PRECISE') return { ok: false, error: 'precision', digits };
      if (error.code === 'MONEY_OUT_OF_RANGE') return { ok: false, error: 'range', digits };
    }
    return { ok: false, error: 'invalid', digits };
  }
}

/** "12.5" with 2 decimals gives 1250, without floats; null when not valid or above `max`. */
export function parseScaled(raw: string, decimals: number, max: number): number | null {
  const text = canonicalAmountText(cleanAmountText(raw));
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text);
  if (match === null) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) return null;
  const value = Number(`${match[1] ?? '0'}${fraction.padEnd(decimals, '0')}`);
  return Number.isSafeInteger(value) && value <= max ? value : null;
}

/** An optional amount field: empty is 0, null while it does not read. */
export function optionalMinor(text: string, currency: string): number | null {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? parsed.amount : null;
}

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

/* How a receipt's fee is split (04 Algorithms 3.16, I26); the money of each rule is core's. */

export const SERVICE_SPLIT_MODES: readonly ServiceSplitMode[] = ServiceSplitMode.options;

export function defaultServiceSplit(): ServiceSplit {
  return { ...SPLIT_SERVICE_DEFAULT };
}

/** "One person" keeps the member already chosen, or takes `fallbackMemberId`. */
export function chooseServiceMode(
  current: ServiceSplit,
  mode: ServiceSplitMode,
  fallbackMemberId: string,
): ServiceSplit {
  if (mode !== 'member') return { mode };
  return chooseServiceMember(current.mode === 'member' ? current.member_id : fallbackMemberId);
}

export function chooseServiceMember(memberId: string): ServiceSplit {
  return ServiceSplit.parse({ mode: 'member', member_id: memberId });
}

/** True when the fee goes to one member who is not in the group (an archived or removed one). */
export function serviceSplitProblem(
  rule: ServiceSplit,
  service: number,
  groupMemberIds: readonly string[],
): boolean {
  return service > 0 && rule.mode === 'member' && !groupMemberIds.includes(rule.member_id);
}

/** From a kept draft: anything not valid reads as the default. */
export function restoreServiceSplit(value: unknown): ServiceSplit {
  const parsed = ServiceSplit.safeParse(value);
  return parsed.success ? parsed.data : defaultServiceSplit();
}

/** An amount above 0: the forms then show the choice. */
export function hasServiceCharge(text: string, currency: string): boolean {
  const parsed = parseAmountText(text, currency, { allowZero: true });
  return parsed.ok && parsed.amount > 0;
}

/*
 * Who had an item (the item sheet's "Who had it" card, board ScanItemsWho): the people on a line,
 * and how many of it each had. A count is the person's weight on the line; no entry is 1.
 */

type PeoplePatch = Pick<ItemLineDraft, 'assignees' | 'weights'>;

/** How many of the line a person had: their weight, 1 when none is kept. */
export function countOf(line: ItemLineDraft, memberId: string): number {
  return line.weights?.[memberId] ?? 1;
}

/** The line with these people added, each with a count of 1, in group order. */
export function withPeople(
  line: ItemLineDraft,
  ids: readonly string[],
  order: readonly string[],
): PeoplePatch {
  const on = new Set([...line.assignees, ...ids]);
  return { assignees: order.filter((id) => on.has(id)), weights: { ...line.weights } };
}

/** The line without this person. Their count goes with them. */
export function withoutPerson(line: ItemLineDraft, memberId: string): PeoplePatch {
  const weights = { ...line.weights };
  delete weights[memberId];
  return { assignees: line.assignees.filter((a) => a !== memberId), weights };
}

/** The line with this person's count set; a count under 1 takes them off the line. */
export function withCount(line: ItemLineDraft, memberId: string, count: number): PeoplePatch {
  if (count < 1) return withoutPerson(line, memberId);
  const weights = { ...line.weights };
  if (count === 1) delete weights[memberId];
  else weights[memberId] = count;
  return { assignees: line.assignees, weights };
}

/**
 * Give a line to a member or take it back (Assign items' tap on a row). A saved receipt's counts
 * stay with their members.
 */
export function toggleAssignee(line: ItemLineDraft, memberId: string, order: readonly string[]) {
  return line.assignees.includes(memberId)
    ? withoutPerson(line, memberId)
    : withPeople(line, [memberId], order);
}

/** A preset's parts as the smallest whole counts: 50% / 25% / 25% is 2, 1, 1. */
function presetCounts(preset: PresetRecord, members: readonly string[]): Map<string, number> {
  const { split } = preset.data;
  const parts = (
    split.method === 'percent'
      ? split.inputs.participants.map((p) => [p.member_id, p.basis_points] as const)
      : split.inputs.participants.map((p) => [p.member_id, p.thousandths] as const)
  ).filter(([id, part]) => part > 0 && members.includes(id));
  const divisor = parts.reduce((d, [, part]) => gcd(d, part), 0);
  return new Map(parts.map(([id, part]) => [id, part / divisor]));
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** The line shared as the preset splits, among the members who can have it. Null: no one can. */
export function withPreset(
  line: ItemLineDraft,
  preset: PresetRecord,
  order: readonly string[],
): PeoplePatch | null {
  const counts = presetCounts(preset, order);
  if (counts.size === 0) return null;
  const weights: Record<string, number> = {};
  for (const [id, count] of counts) if (count !== 1) weights[id] = count;
  return { assignees: order.filter((id) => counts.has(id)), weights };
}

/** The preset the line is shared by now (same people, same counts), if any. */
export function presetOnLine(
  line: ItemLineDraft,
  presets: readonly PresetRecord[],
  order: readonly string[],
): PresetRecord | undefined {
  if (line.assignees.length < 2) return undefined;
  const mine = new Map(line.assignees.map((id) => [id, countOf(line, id)]));
  const divisor = [...mine.values()].reduce(gcd, 0);
  return presets.find((preset) => {
    const counts = presetCounts(preset, order);
    return (
      counts.size === mine.size &&
      [...mine].every(([id, count]) => counts.get(id) === count / divisor)
    );
  });
}

/*
 * The numbers of one receipt item in the item sheet (board ScanItemsSheet): quantity, the price
 * of one, the line total and its discount. The draft keeps the line total after the discount
 * (`price`) and the discount itself (`coupon`), as the schema does: the list price is
 * `price + coupon`. Each change here returns the fields to patch, so the line stays one record.
 */

export interface ItemNumbers {
  quantity: number;
  /** Price of one before the discount, or null while the total does not read. */
  each: number | null;
  /** Line total after the discount, or null while it does not read. */
  total: number | null;
  discount: number;
}

type NumbersPatch = Pick<ItemLineDraft, 'price'> &
  Partial<Pick<ItemLineDraft, 'quantity' | 'coupon'>>;

export const MAX_QUANTITY = 999;

export function itemNumbers(line: ItemLineDraft, currency: string): ItemNumbers {
  const quantity = line.quantity ?? 1;
  const discount = line.coupon ?? 0;
  const read = parseAmountText(line.price, currency, { allowZero: true, allowNegative: true });
  const total = read.ok ? read.amount : null;
  const each = total === null ? null : Math.round((total + discount) / quantity);
  return { quantity, each, total, discount };
}

/** A minus line (a voucher) keeps its sign. */
function priceText(amount: number, currency: string): string {
  return `${amount < 0 ? '-' : ''}${amountToInputText(amount, currency)}`;
}

function priceOf(each: number, quantity: number, discount: number, currency: string): string {
  return priceText(each * quantity - discount, currency);
}

/** A new quantity keeps the price of one: the total follows. */
export function withQuantity(
  line: ItemLineDraft,
  quantity: number,
  currency: string,
): NumbersPatch {
  const n = itemNumbers(line, currency);
  const q = Math.min(MAX_QUANTITY, Math.max(1, Math.round(quantity)));
  const patch = { quantity: q === 1 ? undefined : q };
  if (n.each === null) return { price: line.price, ...patch };
  return { price: priceOf(n.each, q, n.discount, currency), ...patch };
}

/** A new price of one: the total follows. Null when the text is not an amount. */
export function withEach(line: ItemLineDraft, text: string, currency: string): NumbersPatch | null {
  const read = parseAmountText(text, currency, { allowZero: true });
  if (!read.ok) return null;
  const n = itemNumbers(line, currency);
  return { price: priceOf(read.amount, n.quantity, n.discount, currency) };
}

/** A new line total, after the discount. Null when the text is not an amount. */
export function withTotal(
  line: ItemLineDraft,
  text: string,
  currency: string,
): NumbersPatch | null {
  const read = parseAmountText(text, currency, { allowZero: true, allowNegative: true });
  if (!read.ok) return null;
  return { price: priceText(read.amount, currency) };
}

/** A new discount keeps the list price: the total follows. Empty text is no discount. */
export function withDiscount(
  line: ItemLineDraft,
  text: string,
  currency: string,
): NumbersPatch | null {
  const read = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  if (!read.ok) return null;
  const n = itemNumbers(line, currency);
  if (n.total === null) return null;
  const list = n.total + n.discount;
  if (read.amount > list) return null;
  return {
    price: amountToInputText(list - read.amount, currency),
    coupon: read.amount === 0 ? undefined : read.amount,
  };
}

/*
 * The rules of Assign items (boards ScanManual, ScanManualExtras, ScanManualTax): which row is
 * open, what closing one drops, a tap that gives an item to a person, and the tax, fee, discount
 * and tip rows under the items.
 *
 * A receipt's tax is `tax`; its tax groups say which part belongs to the lines of each tax code
 * (04 section 3.11). A tax line on some items is a group with its own code, carried by its ticked
 * items; a tax line on all items is the tax no group names, which core shares over the items
 * without a code. An item has one code, so it is ticked on at most one tax line.
 */

/** A group (`code`), or the tax on all other items (`code` null). */
export interface TaxLine {
  code: string | null;
  amount: number;
  /** As stored on a group ("23", "5.5"); null when not typed or on the all-items line. */
  rate: string | null;
}

/** Percent with 4 decimals, as `TaxRatePercent` allows. */
const RATE_DECIMALS = 4;
const RATE_MAX = 100 * 10 ** RATE_DECIMALS;

const minorOf = (text: string, currency: string) => optionalMinor(text, currency) ?? 0;
const groupsOf = (items: ItemsDraft): ItemTaxGroup[] => items.taxGroups ?? [];
const amountText = (amount: number, currency: string) =>
  amount === 0 ? '' : amountToInputText(amount, currency);

/** The tax no group names. */
export function untypedTax(items: ItemsDraft, currency: string): number {
  const named = groupsOf(items).reduce((sum, g) => sum + g.amount, 0);
  return Math.max(0, minorOf(items.tax, currency) - named);
}

/** Each group, then the all-items line when it has tax. */
export function taxLines(items: ItemsDraft, currency: string): TaxLine[] {
  const lines: TaxLine[] = groupsOf(items).map((g) => ({
    code: g.code,
    amount: g.amount,
    rate: g.rate ?? null,
  }));
  const rest = untypedTax(items, currency);
  return rest > 0 ? [...lines, { code: null, amount: rest, rate: null }] : lines;
}

/** Sum of the prices a tax line applies to: its ticked items, or the items with no code. */
export function taxBase(items: ItemsDraft, code: string | null, currency: string): number {
  return items.lines
    .filter((l) => (l.taxCode ?? null) === code)
    .reduce((sum, l) => sum + Math.max(0, minorOf(l.price, currency)), 0);
}

/** The value of the items: what a percent of a fee, tip or discount is taken of. */
export function itemsValue(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + Math.max(0, minorOf(l.price, currency)), 0);
}

/**
 * "23" on 690 gives 159. With `included` the base already holds the tax: "20" on 1200 gives 200.
 * Null when the rate is not valid.
 */
export function amountAtRate(base: number, rate: string, included = false): number | null {
  const scaled = parseScaled(rate, RATE_DECIMALS, RATE_MAX);
  if (scaled === null) return null;
  const whole = 100 * 10 ** RATE_DECIMALS;
  return Math.round((base * scaled) / (included ? whole + scaled : whole));
}

/** The rate an amount is of a base, to at most 2 decimals ("23", "5.5"); null on no base. */
export function rateOf(base: number, amount: number, included = false): string | null {
  // With the tax in the prices, the rate is on the part without it: 200 in 1200 is 20%.
  const net = included ? base - amount : base;
  if (net <= 0 || amount < 0) return null;
  const hundredths = Math.round((amount * 10000) / net);
  if (hundredths > 10000) return null;
  return (hundredths / 100).toString();
}

/** A typed rate as stored ("23", "5.5"), or null when it is not a valid rate. */
export function cleanRate(text: string): string | null {
  const scaled = parseScaled(text, RATE_DECIMALS, RATE_MAX);
  return scaled === null ? null : (scaled / 10 ** RATE_DECIMALS).toString();
}

/** Writes the tax lines back: the groups, and `tax` as the sum of every line. */
function withTax(items: ItemsDraft, groups: ItemTaxGroup[], untyped: number, currency: string) {
  const total = groups.reduce((sum, g) => sum + g.amount, untyped);
  return { ...items, taxGroups: groups, tax: amountText(total, currency) };
}

export function setTaxLine(
  items: ItemsDraft,
  code: string | null,
  amount: number,
  rate: string | null,
  currency: string,
): ItemsDraft {
  if (code === null) return withTax(items, groupsOf(items), amount, currency);
  const groups = groupsOf(items).map((g) =>
    g.code === code ? { code, amount, ...(rate === null ? {} : { rate }) } : g,
  );
  return withTax(items, groups, untypedTax(items, currency), currency);
}

export function canAddGroup(items: ItemsDraft): boolean {
  return groupsOf(items).length < MAX_RECEIPT_TAX_GROUPS;
}

/**
 * A new group with a free code (T1, T2, ...) of `amount`, on every item no other line holds, so
 * it is never on no item.
 */
function newGroup(items: ItemsDraft, amount: number) {
  const used = new Set(groupsOf(items).map((g) => g.code));
  let n = 1;
  while (used.has(`T${n}`)) n += 1;
  const code = `T${n}`;
  const lines = items.lines.map((l) => (l.taxCode === undefined ? { ...l, taxCode: code } : l));
  return { lines, groups: [...groupsOf(items), { code, amount }], code };
}

/** "Some items": the all-items tax becomes a group of its own. */
export function toSomeItems(
  items: ItemsDraft,
  currency: string,
): { items: ItemsDraft; code: string } {
  const made = newGroup(items, untypedTax(items, currency));
  return {
    items: withTax({ ...items, lines: made.lines }, made.groups, 0, currency),
    code: made.code,
  };
}

/** A tax line for some items, with no tax yet. */
export function addTaxGroup(items: ItemsDraft): { items: ItemsDraft; code: string } {
  const made = newGroup(items, 0);
  return { items: { ...items, lines: made.lines, taxGroups: made.groups }, code: made.code };
}

function withoutCode(line: ItemLineDraft): ItemLineDraft {
  const rest = { ...line };
  delete rest.taxCode;
  return rest;
}

/** The group `code` goes and its items lose the code; `untyped` is the tax on all items after. */
function dropGroup(items: ItemsDraft, code: string, untyped: number, currency: string) {
  const lines = items.lines.map((l) => (l.taxCode === code ? withoutCode(l) : l));
  const groups = groupsOf(items).filter((g) => g.code !== code);
  return withTax({ ...items, lines }, groups, untyped, currency);
}

/** "All items": the group's tax applies to all. */
export function toAllItems(items: ItemsDraft, code: string, currency: string): ItemsDraft {
  const group = groupsOf(items).find((g) => g.code === code);
  return dropGroup(items, code, untypedTax(items, currency) + (group?.amount ?? 0), currency);
}

/** Ticking an item takes it off any other tax line. */
export function tickItem(items: ItemsDraft, code: string, lineId: string, on: boolean) {
  return patchedLine(items, lineId, (l) => (on ? { ...l, taxCode: code } : withoutCode(l)));
}

export function removeTaxLine(items: ItemsDraft, code: string | null, currency: string) {
  if (code === null) return withTax(items, groupsOf(items), 0, currency);
  return dropGroup(items, code, untypedTax(items, currency), currency);
}

/** Drop the tax lines with no tax but `keep`. Run when a line closes. */
export function dropEmptyGroups(
  items: ItemsDraft,
  currency: string,
  keep: string | null = null,
): ItemsDraft {
  return groupsOf(items)
    .filter((g) => g.amount === 0 && g.code !== keep)
    .reduce((acc, g) => removeTaxLine(acc, g.code, currency), items);
}

/** The receipt-level amounts other than tax and fees. */
export type ExtraField = 'tip' | 'discount';

/** Empty or not valid is 0. */
export function extraAmount(items: ItemsDraft, field: ExtraField, currency: string): number {
  return minorOf(items[field], currency);
}

/** The fees that count (amount above 0), each with its amount. */
export function feeAmounts(
  items: ItemsDraft,
  currency: string,
): { fee: FeeDraft; amount: number }[] {
  return (items.fees ?? []).flatMap((fee) => {
    const amount = minorOf(fee.amount, currency);
    return amount > 0 ? [{ fee, amount }] : [];
  });
}

export function canAddFee(items: ItemsDraft, currency: string): boolean {
  return feeAmounts(items, currency).length < MAX_RECEIPT_FEES;
}

/** A new unnamed fee at the end, split by item value; empty fees go. Its ID opens its sheet. */
export function addFee(items: ItemsDraft, currency: string): { items: ItemsDraft; id: string } {
  const fee: FeeDraft = { id: newId(), name: '', amount: '', split: defaultServiceSplit() };
  const kept = feeAmounts(items, currency).map((f) => f.fee);
  return { items: { ...items, fees: [...kept, fee] }, id: fee.id };
}

export function setFee(items: ItemsDraft, id: string, patch: Partial<FeeDraft>): ItemsDraft {
  return {
    ...items,
    fees: (items.fees ?? []).map((fee) => (fee.id === id ? { ...fee, ...patch } : fee)),
  };
}

export function removeFee(items: ItemsDraft, id: string): ItemsDraft {
  return { ...items, fees: (items.fees ?? []).filter((fee) => fee.id !== id) };
}

/** Which charge row is open: `tax:all`, `tax:<code>`, `fee:<id>`, or an extra field. */
export type ExtraKey = `tax:${string}` | `fee:${string}` | ExtraField;

/** What "Add tax, tip or charge" can add: `service` adds a fee. */
export type ExtraKind = 'tax' | 'service' | ExtraField;

export const ALL_TAX: ExtraKey = 'tax:all';

export function feeKey(id: string): ExtraKey {
  return `fee:${id}`;
}

export function taxKey(code: string | null): ExtraKey {
  return code === null ? ALL_TAX : `tax:${code}`;
}

/** An item in its sheet (a new one held as `draft` until saved), or a charge row. */
export type ItemsOpen = { line: string; draft?: ItemLineDraft } | { extra: ExtraKey } | null;

/** What the prices typed so far add up to. */
export function pricesSum(items: ItemsDraft, currency: string): number {
  return items.lines.reduce((sum, l) => sum + (linePrice(l, currency) ?? 0), 0);
}

export function itemsAtLimit(items: ItemsDraft): boolean {
  return items.lines.length >= MAX_RECEIPT_ITEMS;
}

/** Extras with no amount go, and so do tax lines with no tax; `keep` is the row about to open. */
export function withoutEmptyExtras(
  items: ItemsDraft,
  currency: string,
  keep: ExtraKey | null,
): ItemsDraft {
  const keepCode = keep?.startsWith('tax:') === true ? keep.slice('tax:'.length) : null;
  let next = dropEmptyGroups(items, currency, keepCode);
  for (const field of ['tip', 'discount'] as const) {
    if (next[field] !== '' && extraAmount(next, field, currency) === 0) {
      next = { ...next, [field]: '' };
    }
  }
  const counted = new Set(feeAmounts(next, currency).map(({ fee }) => fee.id));
  const fees = (next.fees ?? []).filter((fee) => counted.has(fee.id) || feeKey(fee.id) === keep);
  return fees.length === (next.fees ?? []).length ? next : { ...next, fees };
}

/** The items tidied for what opens next: a tax line about to open keeps its group. */
export function tidiedFor(items: ItemsDraft, currency: string, next: ItemsOpen): ItemsDraft {
  return withoutEmptyExtras(items, currency, next !== null && 'extra' in next ? next.extra : null);
}

/** The row a pick from "Add tax, tip or charge" opens, and the items it opens on. */
export function pickedExtra(
  items: ItemsDraft,
  kind: ExtraKind,
  currency: string,
): { open: ExtraKey; items: ItemsDraft } {
  if (kind === 'service') {
    const made = addFee(items, currency);
    return { open: feeKey(made.id), items: made.items };
  }
  if (kind !== 'tax') return { open: kind, items };
  if (taxLines(items, currency).length === 0) return { open: ALL_TAX, items };
  const made = addTaxGroup(items);
  return { open: taxKey(made.code), items: made.items };
}

/** The items with one line changed: by a patch, or by a function of the line. */
export function patchedLine(
  items: ItemsDraft,
  id: string,
  patch: Partial<ItemLineDraft> | ((line: ItemLineDraft) => ItemLineDraft),
): ItemsDraft {
  const next = (l: ItemLineDraft) => (typeof patch === 'function' ? patch(l) : { ...l, ...patch });
  return { ...items, lines: items.lines.map((l) => (l.id === id ? next(l) : l)) };
}

/** The items with this one given to the person, or taken back from them. */
export function toggledItem(
  items: ItemsDraft,
  id: string,
  memberId: string,
  members: readonly MemberOption[],
): ItemsDraft {
  const order = members.map((m) => m.id);
  const line = items.lines.find((l) => l.id === id);
  return line === undefined ? items : patchedLine(items, id, toggleAssignee(line, memberId, order));
}

/** True when a wide window shows every member's toggle on each row. */
export function rowToggles(wide: boolean, members: readonly MemberOption[]): boolean {
  // Past 4 members the toggles would squeeze the item's name to a few letters: rows show avatars.
  return wide && members.length <= 4;
}

export function rowMark(
  id: string,
  openId: string | null,
  hoverId: string | null,
): 'open' | 'hover' | null {
  if (id === openId) return 'open';
  return id === hoverId ? 'hover' : null;
}

/** The tax line, the fee (by ID) or the field a charge sheet edits. */
export type ChargeOf = { tax: TaxLine } | { fee: string } | { field: ExtraField };

export interface ChargeRows {
  taxes: TaxLine[];
  fees: { fee: FeeDraft; amount: number }[];
  fields: ExtraField[];
  open: ChargeOf | null;
}

/** Tax lines, fees, discount, tip: shown when they have an amount or are open. */
export function chargeRows(items: ItemsDraft, currency: string, open: ExtraKey | null): ChargeRows {
  const taxes = taxLines(items, currency);
  if (open === ALL_TAX && !taxes.some((l) => l.code === null)) {
    taxes.push({ code: null, amount: 0, rate: null });
  }
  const amounts = new Map(feeAmounts(items, currency).map(({ fee, amount }) => [fee.id, amount]));
  const fees = (items.fees ?? [])
    .filter((fee) => amounts.has(fee.id) || feeKey(fee.id) === open)
    .map((fee) => ({ fee, amount: amounts.get(fee.id) ?? 0 }));
  const fields = (['discount', 'tip'] as const).filter(
    (f) => f === open || extraAmount(items, f, currency) > 0,
  );
  const tax = taxes.find((l) => taxKey(l.code) === open);
  const fee = fees.find((f) => feeKey(f.fee.id) === open);
  const field = fields.find((f) => f === open);
  const charge: ChargeOf | null =
    tax !== undefined
      ? { tax }
      : fee !== undefined
        ? { fee: fee.fee.id }
        : field === undefined
          ? null
          : { field };
  return { taxes, fees, fields, open: charge };
}

/*
 * Typing in a charge's sheet (boards ScanItemsChargeTax, ScanItemsChargeFee): the amount and its
 * rate fill each other in. Each step gives the text to show and, when it reads, the items.
 */

/**
 * A tax line keeps its amount text here, as a group's amount follows its items; a fee, tip or
 * discount types its amount straight into the draft. A typed rate leads: ticking an item works
 * the amount out again.
 */
export interface ChargeTyping {
  amount: string;
  rate: string;
  rateLeads: boolean;
}

export interface ChargeStep {
  typing: ChargeTyping;
  items: ItemsDraft | null;
}

export function startChargeTyping(
  charge: ChargeOf,
  items: ItemsDraft,
  currency: string,
): ChargeTyping {
  if ('tax' in charge) {
    const line = charge.tax;
    const base = taxBase(items, line.code, currency);
    return {
      amount: amountText(line.amount, currency),
      rate: line.rate ?? rateOf(base, line.amount, items.taxIncluded) ?? '',
      rateLeads: line.rate !== null,
    };
  }
  const amount =
    'field' in charge
      ? items[charge.field]
      : (items.fees?.find((f) => f.id === charge.fee)?.amount ?? '');
  const rate = rateOf(itemsValue(items, currency), optionalMinor(amount, currency) ?? 0) ?? '';
  return { amount: '', rate, rateLeads: false };
}

/** Only a group of some items keeps a rate. */
function storedRate(code: string | null, text: string): string | null {
  return code === null ? null : cleanRate(text);
}

export function typeTaxRate(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  text: string,
  currency: string,
): ChargeStep {
  const typed = { ...typing, rate: text, rateLeads: true };
  const amount = amountAtRate(taxBase(items, code, currency), text, items.taxIncluded);
  if (amount === null) return { typing: typed, items: null };
  return {
    typing: { ...typed, amount: amountText(amount, currency) },
    items: setTaxLine(items, code, amount, storedRate(code, text), currency),
  };
}

export function typeTaxAmount(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  text: string,
  currency: string,
): ChargeStep {
  const typed = { ...typing, amount: text, rateLeads: false };
  const amount = optionalMinor(text, currency);
  if (amount === null) return { typing: typed, items: null };
  const rate = rateOf(taxBase(items, code, currency), amount, items.taxIncluded) ?? '';
  return { typing: { ...typed, rate }, items: setTaxLine(items, code, amount, null, currency) };
}

/** Ticks an item on or off a group; a leading rate works the amount out again. */
export function tickTaxItem(
  typing: ChargeTyping,
  items: ItemsDraft,
  line: TaxLine & { code: string },
  tick: { lineId: string; on: boolean },
  currency: string,
): ChargeStep {
  const { code } = line;
  const next = tickItem(items, code, tick.lineId, tick.on);
  const base = taxBase(next, code, currency);
  const amount = typing.rateLeads ? amountAtRate(base, typing.rate, items.taxIncluded) : null;
  if (amount === null) {
    const rate = rateOf(base, line.amount, items.taxIncluded) ?? '';
    return { typing: { ...typing, rate }, items: next };
  }
  return {
    typing: { ...typing, amount: amountText(amount, currency) },
    items: setTaxLine(next, code, amount, storedRate(code, typing.rate), currency),
  };
}

/** "Already in the prices": the rate is worked out again from the amount typed. */
export function setTaxIncluded(
  typing: ChargeTyping,
  items: ItemsDraft,
  code: string | null,
  included: boolean,
  currency: string,
): ChargeStep {
  const amount = optionalMinor(typing.amount, currency);
  const rate =
    amount === null
      ? typing.rate
      : (rateOf(taxBase(items, code, currency), amount, included) ?? '');
  return { typing: { ...typing, rate }, items: { ...items, taxIncluded: included } };
}

/** The rate for an amount typed, or null to leave the rate as it is. */
export function rateForAmount(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = optionalMinor(text, currency);
  if (amount === null) return null;
  return amount === 0 ? '' : (rateOf(itemsValue(items, currency), amount) ?? '');
}

/** The amount text for a rate typed, or null to leave the amount as it is. */
export function amountForRate(items: ItemsDraft, currency: string, text: string): string | null {
  const amount = amountAtRate(itemsValue(items, currency), text);
  return amount === null ? null : amountText(amount, currency);
}

/*
 * What the Items tab of the split card shows (boards AddExpenseItemsNew, EditExpenseItems):
 * who had how many items, whether the receipt has tax, tip, a service charge or a discount, and
 * what the items still need to reach the amount.
 */

export function itemCounts(items: ItemsDraft): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of items.lines) {
    for (const id of line.assignees) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function unassignedCount(items: ItemsDraft): number {
  return items.lines.filter((l) => l.assignees.length === 0).length;
}

/** True when the receipt has more than its lines: tax on top, a tip, a service charge, a discount. */
export function hasExtras(preview: ItemSplitPreview | null): boolean {
  if (preview === null) return false;
  const r = preview.receipt;
  return r.tax !== 0 || r.tip !== 0 || r.service !== 0 || r.discount !== 0;
}

/**
 * How the items stand against the amount: `left` while they add up to less, `over` past it, and
 * `even` when they match or no amount was typed (the items total becomes the amount).
 */
export type ItemsGap =
  { kind: 'even' } | { kind: 'left'; gap: number } | { kind: 'over'; gap: number };

export function itemsGap(total: number | null, receiptTotal: number | null): ItemsGap {
  if (total === null || receiptTotal === null) return { kind: 'even' };
  const gap = Math.abs(total) - receiptTotal;
  if (gap > 0) return { kind: 'left', gap };
  if (gap < 0) return { kind: 'over', gap: -gap };
  return { kind: 'even' };
}

export interface SplitFooter {
  text: string;
  /** Exact amounts that do not add up: Save waits (board AddExpenseExact). */
  blocked: boolean;
}

/** The line above Save. */
export function splitFooter(
  split: SplitDraft,
  evaluation: SplitEvaluation,
  total: number | null,
  currency: string,
  /** The amount field is empty: Save waits for it (board AddExpenseNoAmount). */
  amountEmpty = false,
): SplitFooter {
  const e = t.sheets.expense;
  if (split.method === 'item') return itemsFooter(split, evaluation, total, currency);
  // A new expense starts with nobody: Save waits until people are added with the chips.
  if (split.included.length === 0) return { text: e.noPeople, blocked: true };
  if (amountEmpty) {
    return { text: e.waysNoAmount(split.included.length), blocked: true };
  }
  const shares = evaluation.shares;
  const { balance } = evaluation;
  if (split.method === 'exact' && balance.unit === 'money' && total !== null) {
    const gap = formatAmount(balance.gap, currency);
    if (balance.kind === 'short') return { text: e.exactLeft(gap), blocked: true };
    if (balance.kind === 'over') return { text: e.exactOver(gap), blocked: true };
  }
  if (total === null || shares === null) return { text: e.noAmount, blocked: false };
  const amount = formatAmount(total, currency);
  if (split.method === 'weight') {
    const whole = totalShares(split);
    if (whole > 0) {
      const each = formatAmount(Math.round(total / whole), currency);
      return { text: e.byShares(amount, sharesText(whole), each), blocked: false };
    }
  }
  const parts = shares.map((s) => s.amount).filter((a) => a !== 0);
  const high = Math.max(...parts.map(Math.abs));
  const low = Math.min(...parts.map(Math.abs));
  if (split.method === 'equal' && parts.length > 1 && high - low === 1) {
    const sign = total < 0 ? -1 : 1;
    return {
      text: e.nearlyEven(
        amount,
        parts.length,
        formatAmount(sign * high, currency),
        formatAmount(sign * low, currency),
      ),
      blocked: false,
    };
  }
  return { text: footerSummary(total, shares, currency), blocked: false };
}

/**
 * The line above Save on the Items tab (boards AddExpenseItemsNew, ScanManual): with no items,
 * "€38.00 · add items to split it"; items that do not reach the amount, or go past it, hold Save.
 * With no amount typed the items total becomes the amount.
 */
function itemsFooter(
  split: SplitDraft,
  evaluation: SplitEvaluation,
  total: number | null,
  currency: string,
): SplitFooter {
  const c = t.sheets.items;
  if (split.items.lines.length === 0) {
    return {
      text: total === null ? c.footerEmptyNoAmount : c.footerEmpty(formatAmount(total, currency)),
      // Save stays as drawn and says what is missing when tapped (board AddExpenseItemsNew).
      blocked: false,
    };
  }
  const gap = itemsGap(total, evaluation.receiptTotal);
  if (gap.kind === 'left') return { text: c.left(formatAmount(gap.gap, currency)), blocked: true };
  if (gap.kind === 'over') return { text: c.over(formatAmount(gap.gap, currency)), blocked: true };
  // Items that wait for someone: the amount is there, the split is not yet (an open receipt).
  const free = unassignedCount(split.items);
  const amount = total ?? evaluation.receiptTotal;
  if (free > 0 && amount !== null) {
    return { text: c.footerFree(formatAmount(amount, currency), free), blocked: false };
  }
  return {
    text: footerSummary(total ?? evaluation.receiptTotal, evaluation.shares, currency),
    blocked: false,
  };
}

/** The line above Save: the total, how many people share it, and each share when all are equal. */
function footerSummary(
  total: number | null,
  shares: readonly { amount: number }[] | null,
  currency: string,
): string {
  const s = t.sheets.expense;
  if (total === null || shares === null) return s.noAmount;
  const parts = shares.filter((x) => x.amount !== 0);
  const amount = formatAmount(total, currency);
  if (parts.length === 0) return s.noAmount;
  const first = parts[0]?.amount ?? 0;
  return parts.every((x) => x.amount === first)
    ? s.even(amount, parts.length, formatAmount(first, currency))
    : s.uneven(amount, parts.length);
}

/*
 * Who to offer when adding people to a split (boards AddExpenseAddPerson, AddExpenseAddMany,
 * AddExpenseMembers), and why a person in the split is not in the group on its date (board
 * AddExpenseExact).
 */

/** How many live expenses each member shares with `meId`. */
export function splitCounts(
  state: Pick<ProjectionState, 'expenses'>,
  meId: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const expense of Object.values(state.expenses)) {
    if (expense.deleted) continue;
    const ids: string[] = expense.data.shares.filter((s) => s.amount !== 0).map((s) => s.member_id);
    if (!ids.includes(meId)) continue;
    for (const id of ids) if (id !== meId) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Most often split with first; a tie keeps the order of `ids`. */
export function byOftenSplit(
  ids: readonly string[],
  counts: ReadonlyMap<string, number>,
): string[] {
  return ids
    .map((id, at) => ({ id, at, n: counts.get(id) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.at - b.at)
    .map((x) => x.id);
}

/** The members not in the split yet, most often split with first: the "Add a member" chips. */
export function addableMembers<T extends { id: string }>(
  members: readonly T[],
  included: readonly string[],
  counts: ReadonlyMap<string, number>,
): T[] {
  const out = members.filter((m) => !included.includes(m.id));
  const order = byOftenSplit(
    out.map((m) => m.id),
    counts,
  );
  return order.flatMap((id) => out.filter((m) => m.id === id));
}

/** Why a member is not in the group on `date`: the day they left before it, or null. */
export function leftBefore(
  state: Pick<ProjectionState, 'members'>,
  memberId: string,
  date: string,
): string | null {
  const member = Object.hasOwn(state.members, memberId) ? state.members[memberId] : undefined;
  if (member === undefined) return null;
  const periods = member.data.periods;
  if (periods.some((p) => p.join_date <= date && (p.leave_date === null || p.leave_date >= date))) {
    return null;
  }
  const ends = periods
    .map((p) => p.leave_date)
    .filter((d): d is string => d !== null && d < date)
    .sort();
  return ends.at(-1) ?? null;
}

/**
 * Of `ids`, those not in the group on `date`: the day they left ("5 Jun"), or null when they
 * had not joined yet. The split and the Paid by card show it as a red line under the name.
 */
export function absentOn(
  state: ProjectionState,
  date: string,
  ids: readonly string[],
  today: string,
): ReadonlyMap<string, string | null> {
  return new Map(
    inactiveOnDate(state, date, ids).map((id) => {
      const left = leftBefore(state, id, date);
      return [id, left === null ? null : formatShortDate(left, today)] as const;
    }),
  );
}
