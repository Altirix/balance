import {
  ExpenseCreatedPayload,
  MAX_ITEM_LABEL_LENGTH,
  MAX_ITEM_QUANTITY,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_TAX_GROUPS,
  normalizeLabel,
  type CategoryId,
  type Item,
  type ItemId,
  type MemberId,
  type RateSource,
  type ServiceSplit,
} from '@balance/schema';
import { convertExpenseLines } from '../fx/lines';
import { FxError } from '../fx/errors';
import { isCurrencyCode } from '../money/currency';
import { MONEY_MAX_ABS } from '../money/limits';
import { validateExpenseInvariants } from '../projection/invariants';
import { SplitError } from '../split/errors';
import { serviceSplitInput, type ItemSplitInputs } from '../split/item';
import { deriveReceiptShares } from './assign';
import { ReceiptError } from './errors';
import {
  attachCoupon,
  groupTaxAmount,
  inferTaxCodes,
  inferTaxMode,
  normalizeTaxCode,
  normalizeTaxRate,
} from './tax';

/**
 * One line of a scan draft, as the scan step gives it. `line_minor` is the price of the
 * whole line (all units) in minor units of the receipt currency. Negative is a discount line.
 */
export interface ReceiptScanItem {
  readonly name: string;
  readonly quantity?: number | null;
  readonly line_minor: number;
  /** Tax code printed on the line. Cleaned with `normalizeTaxCode`; unknown codes are dropped. */
  readonly tax_code?: string | null;
  /** Coupons printed under the line, positive. The line then costs `line_minor - coupon_minor`. */
  readonly coupon_minor?: number | null;
}

/** One printed tax summary row (`ScanDraftTaxGroup` fits). */
export interface ReceiptScanTaxGroup {
  readonly code: string;
  /** Percent text such as `20` or `8.875`. */
  readonly rate?: string | null;
  readonly net_minor?: number | null;
  readonly tax_minor?: number | null;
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
  /** The printed tax summary, one row for each code. */
  readonly tax_groups?: readonly ReceiptScanTaxGroup[] | null;
  /** Printed number of items. */
  readonly item_count?: number | null;
  /** Printed savings, positive. */
  readonly savings_minor?: number | null;
}

/** One tax group of a draft: the tax that the lines with `code` carry (04 section 3.11). */
export interface ReceiptTaxGroup {
  readonly code: string;
  /** Percent text, for display. Null when not printed. */
  readonly rate: string | null;
  /** Tax of the group in minor units: printed, or rate times the lines. */
  readonly amount: number;
}

/** One line of a receipt draft. */
export interface ReceiptLine {
  readonly item_id: ItemId;
  /** Line name after white space clean up. May be empty: the expense then uses `unnamedItem`. */
  readonly name: string;
  /** Display only. Null when unknown. */
  readonly quantity: number | null;
  /** Price of the whole line in minor units, after its coupons. Negative is a discount line. */
  readonly price: number;
  readonly assignees: readonly { readonly member_id: MemberId; readonly weight: number }[];
  /** Tax code of a tax group of the draft, or null or absent for an untyped line. */
  readonly tax_code?: string | null;
  /** Coupons taken off the line, positive, for display. Absent or 0 when none. */
  readonly coupon?: number;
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
  /**
   * How the service charge is split (04 section 3.16, I26). Absent or null: in proportion to the
   * items, as before. A scan never sets it; the member picks it on the review.
   */
  readonly service_split?: ServiceSplit | null;
  readonly tip: number;
  /** Total printed on the receipt, or null when unknown. */
  readonly statedTotal: number | null;
  /**
   * Tax groups (04 section 3.11). Absent or empty: all tax is untyped, as before. Each code
   * appears once, every line code names a group, and the amounts sum to at most `tax`.
   */
  readonly tax_groups?: readonly ReceiptTaxGroup[];
  /** Printed item count, for the review. */
  readonly printedItemCount?: number | null;
  /** Printed savings, for the review. */
  readonly printedSavings?: number | null;
}

/** Options of `receiptDraftFromScan`. */
export interface ReceiptDraftOptions {
  /** Makes a new item ID (UUIDv7). Core has no random, so the caller passes `newId`. */
  readonly newItemId: () => string;
  /**
   * What to do with negative lines. `discount` (default): add them to the receipt discount, so
   * they are spread in proportion to the item subtotals and need no member. `lines`: keep them as
   * discount lines that members assign like items. `coupons`: put each negative line on the line
   * just before it as a coupon when they fit (`attachCoupon`), so whoever takes the item gets its
   * coupon; the others go to the receipt discount.
   */
  readonly negativeLines?: 'discount' | 'lines' | 'coupons';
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

interface DraftLine {
  readonly item_id: ItemId;
  readonly name: string;
  readonly quantity: number | null;
  readonly line_minor: number;
  readonly coupon_minor?: number | undefined;
  readonly tax_code?: string | null | undefined;
}

/**
 * Builds a receipt draft from a scan. Every line gets a new stable item ID and no member.
 * Throws ReceiptError for an unknown currency, an invalid amount, no lines, or too many lines.
 * Tax data (04 section 3.11): codes are cleaned; the printed summary gives the groups; when
 * `tax_included` is null or missing, the sums tell (`inferTaxMode`), else the flag wins; a line with no
 * readable code may get one from the summary (`inferTaxCodes`); a group amount is the printed
 * tax, else rate times its lines. Then the tax is the sum of the groups when that is larger or
 * when every line has a code. Codes that name no group are dropped, and a group whose lines do
 * not sum above 0 is dropped with its codes, so its tax becomes untyped. The draft is always
 * valid for the tax rules of the fold.
 */
export function receiptDraftFromScan(
  scan: ReceiptScanInput,
  options: ReceiptDraftOptions,
): ReceiptDraft {
  if (!isCurrencyCode(scan.currency)) {
    throw new ReceiptError('RECEIPT_CURRENCY_UNKNOWN', `unknown currency ${scan.currency}`);
  }
  const { raw, discount } = draftLines(scan, options);
  if (raw.length === 0) throw new ReceiptError('RECEIPT_NO_ITEMS', 'the receipt has no lines');
  if (raw.length > MAX_RECEIPT_ITEMS) {
    throw new ReceiptError(
      'RECEIPT_TOO_MANY_ITEMS',
      `${raw.length} lines, more than ${MAX_RECEIPT_ITEMS}`,
    );
  }
  const printedTax = amountOf(scan.tax_minor, 'tax');
  const service = amountOf(scan.service_minor, 'service charge');
  const tip = amountOf(scan.tip_minor, 'tip');
  const stated =
    scan.total_minor === null || scan.total_minor === undefined
      ? null
      : amountOf(scan.total_minor, 'total');
  const printed = printedGroupsOf(scan);
  const linesSum = raw.reduce((n, l) => n + lineNet(l), 0);
  const nets = printed.every((p) => p.net !== null) ? printed.map((p) => p.net as number) : null;
  // A flag the reader set (true or false) wins; the sums decide only when it is unknown.
  const taxMode =
    typeof scan.tax_included === 'boolean'
      ? { taxIncluded: scan.tax_included, total: stated, totalExcludesTax: false }
      : inferTaxMode({
          lines: linesSum,
          base: linesSum - discount + service + tip,
          tax: Math.max(
            printedTax,
            printed.reduce((n, p) => n + (p.tax ?? 0), 0),
          ),
          total: stated,
          groupNets: nets,
          stated: scan.tax_included,
        });
  const taxIncluded = taxMode.taxIncluded === true;
  const printedGroups = printed.map((p) => ({
    code: p.code,
    rate: p.rate,
    net_minor: p.net,
    tax_minor: p.tax,
  }));
  const { codes } = inferTaxCodes(raw, printedGroups, taxIncluded);
  const { groups, tax } = taxGroupsOf(printedGroups, raw, codes, taxIncluded, printedTax);
  const kept = new Set(groups.map((g) => g.code));
  const lines: ReceiptLine[] = raw.map((l, i) => {
    const code = codes[i] ?? null;
    return {
      item_id: l.item_id,
      name: l.name,
      quantity: l.quantity,
      price: lineNet(l),
      assignees: [],
      tax_code: code !== null && kept.has(code) ? code : null,
      ...(l.coupon_minor === undefined ? {} : { coupon: l.coupon_minor }),
    };
  });
  const total =
    taxMode.totalExcludesTax && stated !== null && taxMode.total !== null
      ? amountOf(taxMode.total, 'total')
      : stated;
  return {
    currency: scan.currency,
    lines,
    discount,
    tax,
    tax_included: taxIncluded,
    service,
    tip,
    statedTotal: total,
    ...(groups.length > 0 ? { tax_groups: groups } : {}),
    ...printedCounts(scan),
  };
}

/** The amount of a line after its coupon. */
function lineNet(l: DraftLine): number {
  return l.line_minor - (l.coupon_minor ?? 0);
}

/**
 * The lines of a scan with a new item ID each, and the receipt discount. Negative lines go to the
 * discount, stay lines, or become coupons of the line above (`negativeLines`).
 */
function draftLines(
  scan: ReceiptScanInput,
  options: ReceiptDraftOptions,
): { raw: DraftLine[]; discount: number } {
  const mode = options.negativeLines ?? 'discount';
  let discount = amountOf(scan.discount_minor, 'discount');
  const raw: DraftLine[] = [];
  let lastWasLine = false;
  scan.items.forEach((item, i) => {
    const listed = amountOf(item.line_minor, `price of line ${i + 1}`, true);
    const coupon = amountOf(item.coupon_minor, `coupon of line ${i + 1}`);
    if (coupon > 0 && coupon > listed) {
      throw new ReceiptError('RECEIPT_AMOUNT_INVALID', `coupon of line ${i + 1} exceeds its price`);
    }
    const code = normalizeTaxCode(item.tax_code);
    if (listed < 0 && mode !== 'lines') {
      const last = raw[raw.length - 1];
      const canAttach = mode === 'coupons' && lastWasLine && last !== undefined;
      const attached = canAttach && last.line_minor > 0 ? attachCoupon(last, -listed, code) : null;
      if (attached !== null) raw[raw.length - 1] = attached;
      else {
        discount = amountOf(discount - listed, 'discount');
        lastWasLine = false;
      }
      return;
    }
    raw.push({
      item_id: options.newItemId() as ItemId,
      name: nameOf(item.name),
      quantity: quantityOf(item.quantity),
      line_minor: listed,
      ...(coupon > 0 ? { coupon_minor: coupon } : {}),
      tax_code: code,
    });
    lastWasLine = true;
  });
  return { raw, discount };
}

/** A printed tax group with its code and rate cleaned. */
interface PrintedGroup {
  readonly code: string;
  readonly rate: string | null;
  readonly net: number | null;
  readonly tax: number | null;
}

/** Printed groups: clean codes and rates, each code once, at most `MAX_RECEIPT_TAX_GROUPS`. */
function printedGroupsOf(scan: ReceiptScanInput): PrintedGroup[] {
  const printed: PrintedGroup[] = [];
  for (const g of scan.tax_groups ?? []) {
    const code = normalizeTaxCode(g.code);
    if (code === null || printed.some((p) => p.code === code)) continue;
    if (printed.length >= MAX_RECEIPT_TAX_GROUPS) break;
    const net = g.net_minor ?? null;
    const tax = g.tax_minor ?? null;
    printed.push({
      code,
      rate: normalizeTaxRate(g.rate ?? null),
      net: net === null ? null : amountOf(net, `net of tax group ${code}`),
      tax: tax === null ? null : amountOf(tax, `tax of tax group ${code}`),
    });
  }
  return printed;
}

/** A printed tax group as `groupTaxAmount` and `inferTaxCodes` read it. */
interface GroupInput {
  readonly code: string;
  readonly rate: string | null;
  readonly net_minor: number | null;
  readonly tax_minor: number | null;
}

/**
 * Group amounts and the tax. Groups with no value in their lines are dropped (their tax becomes
 * untyped). The tax is the sum of the groups when that is larger or when every line has a code.
 */
function taxGroupsOf(
  printedGroups: readonly GroupInput[],
  raw: readonly DraftLine[],
  codes: readonly (string | null)[],
  taxIncluded: boolean,
  printedTax: number,
): { groups: ReceiptTaxGroup[]; tax: number } {
  const codeSum = (code: string): number =>
    raw.reduce((n, l, i) => n + (codes[i] === code ? lineNet(l) : 0), 0);
  const groups: ReceiptTaxGroup[] = [];
  for (const g of printedGroups) {
    const amount = groupTaxAmount(g, codeSum(g.code), taxIncluded);
    if (amount === null) continue;
    groups.push({ code: g.code, rate: g.rate, amount: amountOf(amount, `tax of ${g.code}`) });
  }
  const groupSum = groups.reduce((n, g) => n + g.amount, 0);
  const allCoded = codes.every((c) => c !== null && groups.some((g) => g.code === c));
  const tax = groups.length > 0 && (groupSum > printedTax || allCoded) ? groupSum : printedTax;
  const used = groups.filter((g) => {
    const hasLine = codes.some((c) => c === g.code);
    return hasLine && (g.amount === 0 || codeSum(g.code) > 0);
  });
  return { groups: used, tax };
}

/** The printed item count and savings, for the review. */
function printedCounts(scan: ReceiptScanInput): {
  printedItemCount?: number;
  printedSavings?: number;
} {
  return {
    ...(scan.item_count === null || scan.item_count === undefined
      ? {}
      : { printedItemCount: scan.item_count }),
    ...(scan.savings_minor === null || scan.savings_minor === undefined
      ? {}
      : { printedSavings: amountOf(scan.savings_minor, 'savings') }),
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
 * How the lines compare with the printed total. `difference` is `stated - computed`:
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

/**
 * The item split inputs of a draft. `service` is written only when above 0, and `service_split`
 * only with a service and a rule other than the default (`serviceSplitInput`); `tax_code`, `coupon`,
 * and `tax_groups` only when present, so a draft without tax data gives the same inputs as before.
 */
export function receiptSplitInputs(draft: ReceiptDraft): ItemSplitInputs {
  return {
    items: draft.lines.map((l) => ({
      item_id: l.item_id,
      price: l.price,
      ...(l.quantity === null ? {} : { quantity: l.quantity }),
      ...(l.tax_code === null || l.tax_code === undefined ? {} : { tax_code: l.tax_code }),
      ...(l.coupon === undefined || l.coupon <= 0 ? {} : { coupon: l.coupon }),
      assignees: l.assignees.map((a) => ({ member_id: a.member_id, weight: a.weight })),
    })),
    discount: draft.discount,
    tax: draft.tax,
    tax_included: draft.tax_included,
    ...(draft.tax_groups === undefined || draft.tax_groups.length === 0
      ? {}
      : {
          tax_groups: draft.tax_groups.map((g) => ({
            code: g.code,
            ...(g.rate === null ? {} : { rate: g.rate }),
            amount: g.amount,
          })),
        }),
    ...(draft.service > 0 ? { service: draft.service } : {}),
    ...serviceSplitInput(draft.service, draft.service_split),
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
 * Builds the full `expense.created` payload of a receipt. The amount is the sum of the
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
  const payerLines = payerLinesOf(options.payers, amount);
  const foreign = draft.currency !== options.baseCurrency;
  if (foreign && options.rate === undefined) {
    throw new ReceiptError('RECEIPT_RATE_MISSING', `${draft.currency} needs a rate`);
  }
  const rate = foreign && options.rate !== undefined ? options.rate.rate : '1';
  const { base_amount, payers } = convertReceipt(amount, draft.currency, options, rate, payerLines);
  const split = { method: 'item' as const, inputs: receiptSplitInputs(draft) };
  const shares = receiptShares(amount, base_amount, payers, split);
  const items = expenseItems(draft, options);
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
  return validExpense(candidate, options.baseCurrency);
}

/** The payer lines of a receipt: one payer of the whole amount, or the given lines. */
function payerLinesOf(
  payersOption: ReceiptExpenseOptions['payers'],
  amount: number,
): { member_id: string; amount: number }[] {
  const payerLines =
    typeof payersOption === 'string'
      ? [{ member_id: payersOption, amount }]
      : payersOption.map((p) => ({ member_id: p.member_id, amount: p.amount }));
  const paid = payerLines.reduce((acc, p) => acc + BigInt(p.amount), 0n);
  if (payerLines.length === 0 || paid !== BigInt(amount)) {
    throw new ReceiptError('RECEIPT_PAYERS_INVALID', `payers sum to ${paid}, not ${amount}`);
  }
  return payerLines;
}

/** The base amount and the payers in the base currency (04 section 4.3). */
function convertReceipt(
  amount: number,
  currency: string,
  options: ReceiptExpenseOptions,
  rate: string,
  payerLines: readonly { member_id: string; amount: number }[],
): { base_amount: number; payers: ExpenseCreatedPayload['payers'] } {
  try {
    const converted = convertExpenseLines({
      amount,
      currency,
      baseCurrency: options.baseCurrency,
      rate,
      payers: payerLines,
      shares: payerLines,
    });
    return {
      base_amount: converted.base_amount,
      payers: converted.payers.map((l) => ({ ...l, member_id: l.member_id as MemberId })),
    };
  } catch (error) {
    if (error instanceof FxError) throw new ReceiptError('RECEIPT_INVALID', error.message);
    throw error;
  }
}

/** The shares of the item split. */
function receiptShares(
  amount: number,
  base_amount: number,
  payers: ExpenseCreatedPayload['payers'],
  split: Parameters<typeof deriveReceiptShares>[1],
): ExpenseCreatedPayload['shares'] {
  try {
    return deriveReceiptShares({ amount, base_amount, payers }, split);
  } catch (error) {
    if (error instanceof SplitError) throw new ReceiptError('RECEIPT_INVALID', error.message);
    throw error;
  }
}

/** The items of the expense: the lines, then discount, tax, service and tip rows. */
function expenseItems(draft: ReceiptDraft, options: ReceiptExpenseOptions): Item[] {
  const { labels } = options;
  const row = (kind: Item['kind'], label: string, value: number): Item => ({
    id: options.newItemId() as ItemId,
    kind,
    label,
    amount: value,
    assignee_ids: [],
  });
  // Each row with its amount, when the draft has one above 0.
  const extras: [Item['kind'], string, number, number][] = [
    ['discount', labels.discount, -draft.discount, draft.discount],
    ['tax', labels.tax, draft.tax, draft.tax],
    ['service', labels.service, draft.service, draft.service],
    ['tip', labels.tip, draft.tip, draft.tip],
  ];
  return [
    ...draft.lines.map((l) => ({
      id: l.item_id,
      kind: 'item' as const,
      label: l.name === '' ? labels.unnamedItem : l.name,
      amount: l.price,
      assignee_ids: l.assignees.map((a) => a.member_id),
    })),
    ...extras.flatMap(([kind, label, value, size]) => (size > 0 ? [row(kind, label, value)] : [])),
  ];
}

/** The payload checked against its schema and the expense rules; throws the first problem. */
function validExpense(candidate: unknown, baseCurrency: string): ExpenseCreatedPayload {
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ReceiptError(
      'RECEIPT_INVALID',
      `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'}`,
    );
  }
  const violations = validateExpenseInvariants(parsed.data, { baseCurrency });
  if (violations.length > 0) {
    const v = violations[0];
    throw new ReceiptError('RECEIPT_INVALID', `${v?.invariant ?? ''} ${v?.message ?? ''}`);
  }
  return parsed.data;
}
