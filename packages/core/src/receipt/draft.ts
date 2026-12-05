import {
  ExpenseCreatedPayload,
  MAX_ITEM_LABEL_LENGTH,
  MAX_ITEM_QUANTITY,
  MAX_RECEIPT_ITEMS,
  normalizeLabel,
  type CategoryId,
  type Item,
  type ItemId,
  type MemberId,
  type RateSource,
} from '@balance/schema';
import { convertExpenseLines } from '../fx/lines';
import { FxError } from '../fx/errors';
import { isCurrencyCode } from '../money/currency';
import { MONEY_MAX_ABS } from '../money/limits';
import { validateExpenseInvariants } from '../projection/invariants';
import { SplitError } from '../split/errors';
import type { ItemSplitInputs } from '../split/item';
import { deriveReceiptShares } from './assign';
import { ReceiptError } from './errors';

/**
 * One line of a scan draft, as the scan step gives it (M5-02). `line_minor` is the price of the
 * whole line (all units) in minor units of the receipt currency. Negative is a discount line.
 */
export interface ReceiptScanItem {
  readonly name: string;
  readonly quantity?: number | null;
  readonly line_minor: number;
}

/**
 * Input of `receiptDraftFromScan`: plain values, so core needs no scan schema. The scan draft of
 * the API (`ScanDraft` in packages/schema) fits this shape: its items carry `name`, `quantity`,
 * `line_minor`, and the receipt carries `tax_minor`, `tip_minor`, `discount_minor` (a positive
 * reduction), and `total_minor` (null when unread). Absent amounts are 0.
 */
export interface ReceiptScanInput {
  readonly currency: string;
  readonly items: readonly ReceiptScanItem[];
  readonly tax_minor?: number | null;
  /** True when the item prices already contain the tax: the tax is shown, not added (section 3.2). */
  readonly tax_included?: boolean | null;
  readonly service_minor?: number | null;
  readonly tip_minor?: number | null;
  /** Receipt-level discount as a positive reduction. */
  readonly discount_minor?: number | null;
  /** Total printed on the receipt, or null when unknown. */
  readonly total_minor?: number | null;
}

/** One line of a receipt draft. */
export interface ReceiptLine {
  readonly item_id: ItemId;
  /** Line name after white space clean up. May be empty: the expense then uses `unnamedItem`. */
  readonly name: string;
  /** Display only. Null when unknown. */
  readonly quantity: number | null;
  /** Price of the whole line in minor units. Negative is a discount line. */
  readonly price: number;
  readonly assignees: readonly { readonly member_id: MemberId; readonly weight: number }[];
}

/** A receipt under review, before it becomes an expense (05 User flows g). */
export interface ReceiptDraft {
  readonly currency: string;
  readonly lines: readonly ReceiptLine[];
  /** Receipt-level discount, 0 or more. */
  readonly discount: number;
  readonly tax: number;
  readonly tax_included: boolean;
  readonly service: number;
  readonly tip: number;
  /** Total printed on the receipt, or null when unknown. */
  readonly statedTotal: number | null;
}

/** Options of `receiptDraftFromScan`. */
export interface ReceiptDraftOptions {
  /** Makes a new item ID (UUIDv7). Core has no random, so the caller passes `newId`. */
  readonly newItemId: () => string;
  /**
   * What to do with negative lines. `discount` (default): add them to the receipt discount, so
   * they are spread in proportion to the item subtotals and need no member. `lines`: keep them as
   * discount lines that members assign like items.
   */
  readonly negativeLines?: 'discount' | 'lines';
}

function amountOf(value: number | null | undefined, what: string, allowNegative = false): number {
  const v = value ?? 0;
  if (!Number.isSafeInteger(v) || Math.abs(v) > MONEY_MAX_ABS || (!allowNegative && v < 0)) {
    throw new ReceiptError('RECEIPT_AMOUNT_INVALID', `${what} ${String(v)} is not valid`);
  }
  return v === 0 ? 0 : v;
}

function quantityOf(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_ITEM_QUANTITY ? value : null;
}

/** Clean line name: NFC, one space for each run of white space, at most the label length. */
function nameOf(text: string): string {
  return [...normalizeLabel(text)].slice(0, MAX_ITEM_LABEL_LENGTH).join('').trim();
}

/**
 * Builds a receipt draft from a scan (M5-04). Every line gets a new stable item ID and no member.
 * Throws ReceiptError for an unknown currency, an invalid amount, no lines, or too many lines.
 */
export function receiptDraftFromScan(
  scan: ReceiptScanInput,
  options: ReceiptDraftOptions,
): ReceiptDraft {
  if (!isCurrencyCode(scan.currency)) {
    throw new ReceiptError('RECEIPT_CURRENCY_UNKNOWN', `unknown currency ${scan.currency}`);
  }
  const keepNegative = options.negativeLines === 'lines';
  let discount = amountOf(scan.discount_minor, 'discount');
  const lines: ReceiptLine[] = [];
  scan.items.forEach((item, i) => {
    const price = amountOf(item.line_minor, `price of line ${i + 1}`, true);
    if (price < 0 && !keepNegative) {
      discount = amountOf(discount - price, 'discount');
      return;
    }
    lines.push({
      item_id: options.newItemId() as ItemId,
      name: nameOf(item.name),
      quantity: quantityOf(item.quantity),
      price,
      assignees: [],
    });
  });
  if (lines.length === 0) throw new ReceiptError('RECEIPT_NO_ITEMS', 'the receipt has no lines');
  if (lines.length > MAX_RECEIPT_ITEMS) {
    throw new ReceiptError(
      'RECEIPT_TOO_MANY_ITEMS',
      `${lines.length} lines, more than ${MAX_RECEIPT_ITEMS}`,
    );
  }
  const total = scan.total_minor;
  return {
    currency: scan.currency,
    lines,
    discount,
    tax: amountOf(scan.tax_minor, 'tax'),
    tax_included: scan.tax_included === true,
    service: amountOf(scan.service_minor, 'service charge'),
    tip: amountOf(scan.tip_minor, 'tip'),
    statedTotal: total === null || total === undefined ? null : amountOf(total, 'total'),
  };
}

/** Sum of a draft (I14): lines - discount + tax (0 when included) + service + tip. */
export function receiptComputedTotal(draft: ReceiptDraft): number {
  let sum = 0n;
  for (const line of draft.lines) sum += BigInt(line.price);
  sum += BigInt(-draft.discount + (draft.tax_included ? 0 : draft.tax) + draft.service + draft.tip);
  if (sum > BigInt(MONEY_MAX_ABS) || sum < -BigInt(MONEY_MAX_ABS)) {
    throw new ReceiptError('RECEIPT_AMOUNT_INVALID', `receipt sum ${sum} is out of range`);
  }
  return Number(sum);
}

/**
 * How the lines compare with the printed total (M5-04). `difference` is `stated - computed`:
 * above 0 means lines are missing or too low, below 0 means lines are too high.
 */
export type ReceiptTotalCheck =
  | { readonly kind: 'no_stated_total'; readonly computed: number }
  | { readonly kind: 'match'; readonly computed: number; readonly stated: number }
  | {
      readonly kind: 'mismatch';
      readonly computed: number;
      readonly stated: number;
      readonly difference: number;
    };

/** Compares the sum of the lines with the printed total. */
export function checkReceiptTotal(draft: ReceiptDraft): ReceiptTotalCheck {
  const computed = receiptComputedTotal(draft);
  const stated = draft.statedTotal;
  if (stated === null) return { kind: 'no_stated_total', computed };
  if (stated === computed) return { kind: 'match', computed, stated };
  return { kind: 'mismatch', computed, stated, difference: stated - computed };
}

/**
 * Ways to resolve a total mismatch:
 * - `adjustment_line`: add one line with the difference as its price (negative when the lines
 *   are too high). It has no member, so it must be assigned like any line, or split among all.
 * - `use_computed_total`: trust the lines; the stated total becomes their sum.
 */
export type ReceiptMismatchResolution = 'adjustment_line' | 'use_computed_total';

/**
 * Resolves a total mismatch. Returns the draft unchanged when there is no mismatch. `name` is the
 * label of the adjustment line, from the caller's strings.
 */
export function resolveReceiptTotal(
  draft: ReceiptDraft,
  resolution: ReceiptMismatchResolution,
  options: { readonly newItemId: () => string; readonly name: string },
): ReceiptDraft {
  const check = checkReceiptTotal(draft);
  if (check.kind !== 'mismatch') return draft;
  if (resolution === 'use_computed_total') return { ...draft, statedTotal: check.computed };
  if (draft.lines.length >= MAX_RECEIPT_ITEMS) {
    throw new ReceiptError('RECEIPT_TOO_MANY_ITEMS', 'no room for an adjustment line');
  }
  const line: ReceiptLine = {
    item_id: options.newItemId() as ItemId,
    name: nameOf(options.name),
    quantity: null,
    price: check.difference,
    assignees: [],
  };
  return { ...draft, lines: [...draft.lines, line] };
}

/** The item split inputs of a draft. `service` is written only when above 0. */
export function receiptSplitInputs(draft: ReceiptDraft): ItemSplitInputs {
  return {
    items: draft.lines.map((l) => ({
      item_id: l.item_id,
      price: l.price,
      ...(l.quantity === null ? {} : { quantity: l.quantity }),
      assignees: l.assignees.map((a) => ({ member_id: a.member_id, weight: a.weight })),
    })),
    discount: draft.discount,
    tax: draft.tax,
    tax_included: draft.tax_included,
    ...(draft.service > 0 ? { service: draft.service } : {}),
    tip: draft.tip,
  };
}

/** Labels of the display rows. They come from the web strings, not from core. */
export interface ReceiptRowLabels {
  readonly unnamedItem: string;
  readonly discount: string;
  readonly tax: string;
  readonly service: string;
  readonly tip: string;
}

/** Options of `buildReceiptExpense`. */
export interface ReceiptExpenseOptions {
  readonly title: string;
  readonly expenseDate: string;
  readonly categoryId: CategoryId;
  /** One payer for the whole total, or payer lines in minor units that sum to it. */
  readonly payers: MemberId | readonly { readonly member_id: MemberId; readonly amount: number }[];
  readonly baseCurrency: string;
  /** Required when the receipt currency is not the base currency. */
  readonly rate?: {
    readonly rate: string;
    readonly source: RateSource;
    readonly rateDate: string | null;
  };
  readonly labels: ReceiptRowLabels;
  readonly newItemId: () => string;
  readonly note?: string | null;
}

/**
 * Builds the full `expense.created` payload of a receipt (M5-04). The amount is the sum of the
 * lines, so the shares always sum to it exactly. A draft with an unassigned line gives an open
 * receipt (I21): stored and shared for tap-to-assign, but its shares are the payer lines, so it
 * does not count until every line has a member. A foreign currency receipt converts once for the
 * total; payer and share base amounts are allocated from it (04 section 4.3).
 * Throws ReceiptError: `RECEIPT_TOTAL_MISMATCH` (resolve it first), `RECEIPT_PAYERS_INVALID`,
 * `RECEIPT_RATE_MISSING`, or `RECEIPT_INVALID` (with the first broken rule in the message).
 */
export function buildReceiptExpense(
  draft: ReceiptDraft,
  options: ReceiptExpenseOptions,
): ExpenseCreatedPayload {
  const check = checkReceiptTotal(draft);
  if (check.kind === 'mismatch') {
    throw new ReceiptError(
      'RECEIPT_TOTAL_MISMATCH',
      `lines sum to ${check.computed}, the receipt says ${check.stated}`,
    );
  }
  const amount = check.computed;
  const payerLines =
    typeof options.payers === 'string'
      ? [{ member_id: options.payers, amount }]
      : options.payers.map((p) => ({ member_id: p.member_id, amount: p.amount }));
  const paid = payerLines.reduce((acc, p) => acc + BigInt(p.amount), 0n);
  if (payerLines.length === 0 || paid !== BigInt(amount)) {
    throw new ReceiptError('RECEIPT_PAYERS_INVALID', `payers sum to ${paid}, not ${amount}`);
  }
  const foreign = draft.currency !== options.baseCurrency;
  if (foreign && options.rate === undefined) {
    throw new ReceiptError('RECEIPT_RATE_MISSING', `${draft.currency} needs a rate`);
  }
  const rate = foreign && options.rate !== undefined ? options.rate.rate : '1';
  let base_amount: number;
  let payers: ExpenseCreatedPayload['payers'];
  try {
    const converted = convertExpenseLines({
      amount,
      currency: draft.currency,
      baseCurrency: options.baseCurrency,
      rate,
      payers: payerLines,
      shares: payerLines,
    });
    base_amount = converted.base_amount;
    payers = converted.payers.map((l) => ({ ...l, member_id: l.member_id as MemberId }));
  } catch (error) {
    if (error instanceof FxError) throw new ReceiptError('RECEIPT_INVALID', error.message);
    throw error;
  }
  const split = { method: 'item' as const, inputs: receiptSplitInputs(draft) };
  let shares: ExpenseCreatedPayload['shares'];
  try {
    shares = deriveReceiptShares({ amount, base_amount, payers }, split);
  } catch (error) {
    if (error instanceof SplitError) throw new ReceiptError('RECEIPT_INVALID', error.message);
    throw error;
  }
  const { labels } = options;
  const row = (kind: Item['kind'], label: string, value: number): Item => ({
    id: options.newItemId() as ItemId,
    kind,
    label,
    amount: value,
    assignee_ids: [],
  });
  const items: Item[] = [
    ...draft.lines.map((l) => ({
      id: l.item_id,
      kind: 'item' as const,
      label: l.name === '' ? labels.unnamedItem : l.name,
      amount: l.price,
      assignee_ids: l.assignees.map((a) => a.member_id),
    })),
    ...(draft.discount > 0 ? [row('discount', labels.discount, -draft.discount)] : []),
    ...(draft.tax > 0 ? [row('tax', labels.tax, draft.tax)] : []),
    ...(draft.service > 0 ? [row('service', labels.service, draft.service)] : []),
    ...(draft.tip > 0 ? [row('tip', labels.tip, draft.tip)] : []),
  ];
  const candidate = {
    title: options.title,
    expense_date: options.expenseDate,
    category_id: options.categoryId,
    amount,
    currency: draft.currency,
    rate,
    rate_source: foreign && options.rate !== undefined ? options.rate.source : 'provider',
    ...(foreign && options.rate?.rateDate != null ? { rate_date: options.rate.rateDate } : {}),
    base_amount,
    payers,
    split,
    shares,
    items,
    preset_id: null,
    recurring_bill_id: null,
    occurrence_date: null,
    note: options.note ?? null,
  };
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ReceiptError(
      'RECEIPT_INVALID',
      `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'}`,
    );
  }
  const violations = validateExpenseInvariants(parsed.data, {
    baseCurrency: options.baseCurrency,
  });
  if (violations.length > 0) {
    const v = violations[0];
    throw new ReceiptError('RECEIPT_INVALID', `${v?.invariant ?? ''} ${v?.message ?? ''}`);
  }
  return parsed.data;
}
