import { at } from '../lookup';
import {
  MAX_RECEIPT_PICTURES,
  RECEIPT_BOX_SCALE,
  type ExpenseCreatedPayload,
  type MemberPeriod,
  type Payer,
  type Share,
  type SettlementCreatedPayload,
  type Split,
} from '@balance/schema';
import { convertMinor } from '../fx';
import { FxError } from '../fx';
import { allocateBaseLines } from '../fx';
import { formatRate, parseRate, type DecimalRate } from '../fx';
import { isCurrencyCode } from '../money/currency';
import { computeShares, itemShareOutcome, type ItemShareOutcome } from '../split/compute';
import { SplitError, type SplitErrorCode } from '../split/errors';
import {
  itemAssignmentIssue,
  itemSplitMemberIds,
  openReceiptError,
  receiptFees,
} from '../split/item';
import { PERCENT_SPLIT_TOTAL } from './constants';
import type { InvariantViolation } from './errors';

/** What `itemShareOutcome` gave for one item split at one amount (M5 security review, U1). */
export interface KnownItemShareOutcome {
  /** The split object the outcome is for. Used only when it is the very split of the expense. */
  readonly split: Split;
  /** The amount the outcome is for. Used only when it equals the amount of the expense. */
  readonly amount: number;
  readonly outcome: ItemShareOutcome;
}

/** Options for expense checks that need group context. */
export interface ExpenseInvariantOptions {
  /** Group base currency. When it equals the expense currency, base amounts equal amounts (I12). */
  readonly baseCurrency?: string;
  /**
   * The outcome of the item split of this expense, when the caller just derived it (M5 review, U1:
   * one breakdown for each event). Ignored unless its split is the same object and its amount
   * the same number as the expense's.
   */
  readonly itemOutcome?: KnownItemShareOutcome;
}

function total(values: readonly number[]): bigint {
  return values.reduce((acc, v) => acc + BigInt(v), 0n);
}

function sameSignOrZero(value: number, reference: number): boolean {
  return value === 0 || value > 0 === reference > 0;
}

type SplitInputs<M extends Split['method']> = Extract<Split, { method: M }>['inputs'];

function percentViolations(inputs: SplitInputs<'percent'>): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const p of inputs.participants) {
    const bp = p.basis_points;
    if (!Number.isSafeInteger(bp) || bp < 0 || bp > PERCENT_SPLIT_TOTAL) {
      out.push({ invariant: 'I15', message: `percent of ${p.member_id} is not 0 to 10000` });
    }
  }
  if (out.length > 0) return out;
  const sum = total(inputs.participants.map((p) => p.basis_points));
  if (sum !== BigInt(PERCENT_SPLIT_TOTAL)) {
    out.push({ invariant: 'I15', message: `percent inputs sum to ${sum}, not 10000` });
  }
  return out;
}

function weightViolations(inputs: SplitInputs<'weight'>): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  for (const p of inputs.participants) {
    if (!Number.isSafeInteger(p.thousandths) || p.thousandths < 0) {
      out.push({
        invariant: 'I15',
        message: `weight of ${p.member_id} is not an integer 0 or more`,
      });
    }
  }
  if (out.length > 0) return out;
  const sum = total(inputs.participants.map((p) => p.thousandths));
  if (sum <= 0n) out.push({ invariant: 'I15', message: 'weights sum to 0' });
  return out;
}

function itemViolations(inputs: SplitInputs<'item'>, amount?: number): InvariantViolation[] {
  const out = receiptPositionViolations(inputs);
  if (amount === undefined) return out;
  const { items, discount, tax, tax_included, tip } = inputs;
  const receipt =
    total(items.map((i) => i.price)) - BigInt(discount) + BigInt(tax_included ? 0 : tax);
  const fees = total(receiptFees(inputs).map((fee) => fee.amount));
  const sum = receipt + fees + BigInt(tip);
  const expected = BigInt(Math.abs(amount));
  if (sum !== expected) {
    out.push({ invariant: 'I14', message: `receipt total ${sum} is not ${expected}` });
  }
  return out;
}

/**
 * Checks I15 (each percent 0 to 100% with sum 100%, each weight 0 or more with sum above 0)
 * and the exact-split sum (I04).
 */
export function validateSplitInvariants(split: Split, amount?: number): InvariantViolation[] {
  switch (split.method) {
    case 'percent':
      return percentViolations(split.inputs);
    case 'weight':
      return weightViolations(split.inputs);
    case 'exact': {
      const sum = total(split.inputs.participants.map((p) => p.amount));
      if (amount === undefined || sum === BigInt(amount)) return [];
      return [{ invariant: 'I04', message: `exact inputs sum to ${sum}, not ${amount}` }];
    }
    case 'item':
      return itemViolations(split.inputs, amount);
    case 'equal':
      return [];
  }
}

/**
 * Checks I24 (02 Architecture 13.5): at most `MAX_RECEIPT_PICTURES` receipt pictures, each
 * attachment once, and every line position (each place of `positions` too) names one of them
 * with boxes inside the picture (0 to `RECEIPT_BOX_SCALE`, with a size). The schema checks the same; the fold checks it again
 * so a projection never holds a position that points nowhere. Positions never change money.
 */
export function receiptPositionViolations(
  inputs: Extract<Split, { method: 'item' }>['inputs'],
): InvariantViolation[] {
  const pictures = inputs.receipt_pictures ?? [];
  const out: InvariantViolation[] = [];
  if (pictures.length > MAX_RECEIPT_PICTURES) {
    out.push({ invariant: 'I24', message: `${pictures.length} receipt pictures` });
  }
  if (new Set(pictures.map((p) => p.attachment_id)).size !== pictures.length) {
    out.push({ invariant: 'I24', message: 'a receipt picture is listed twice' });
  }
  const boxOk = (b: { x0: number; y0: number; x1: number; y1: number }): boolean =>
    [b.x0, b.y0, b.x1, b.y1].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= RECEIPT_BOX_SCALE,
    ) &&
    b.x0 < b.x1 &&
    b.y0 < b.y1;
  for (const line of inputs.items) {
    const places = [
      ...(line.position === undefined ? [] : [line.position]),
      ...(line.positions ?? []),
    ];
    for (const p of places) {
      if (!Number.isSafeInteger(p.picture) || p.picture < 0 || p.picture >= pictures.length) {
        out.push({ invariant: 'I24', message: `line ${line.item_id} names no receipt picture` });
      } else if (!boxOk(p.box) || (p.coupon !== undefined && !boxOk(p.coupon))) {
        out.push({
          invariant: 'I24',
          message: `line ${line.item_id} has a box outside its picture`,
        });
      }
    }
  }
  return out;
}

function checkLines(
  label: string,
  invariant: 'I04' | 'I05',
  lines: readonly (Share | Payer)[],
  expense: ExpenseCreatedPayload,
  out: InvariantViolation[],
): void {
  const sum = total(lines.map((l) => l.amount));
  if (sum !== BigInt(expense.amount)) {
    out.push({ invariant, message: `${label} sum to ${sum}, not ${expense.amount}` });
  }
  const baseSum = total(lines.map((l) => l.base_amount));
  if (baseSum !== BigInt(expense.base_amount)) {
    out.push({
      invariant,
      message: `${label} base amounts sum to ${baseSum}, not ${expense.base_amount}`,
    });
  }
  for (const line of lines) {
    if (!sameSignOrZero(line.amount, expense.amount)) {
      out.push({ invariant: 'I07', message: `${label} line of ${line.member_id} has wrong sign` });
    }
    if (!sameSignOrZero(line.base_amount, expense.amount)) {
      out.push({ invariant: 'I07', message: `${label} base of ${line.member_id} has wrong sign` });
    }
  }
}

/**
 * Checks the cross-field money rules of one expense: I04, I05, I07, I11, I12, I14, I15,
 * SHARES_MATCH_SPLIT, and BASE_MATCHES_RATE (only with a base currency).
 * Payer base amounts must also sum to the base amount, so balances sum to 0 (I17).
 * Returns the violations; an empty list means valid.
 */
export function validateExpenseInvariants(
  expense: ExpenseCreatedPayload,
  options: ExpenseInvariantOptions = {},
): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  if (expense.amount === 0) out.push({ invariant: 'I07', message: 'amount is 0' });
  if (!sameSignOrZero(expense.base_amount, expense.amount)) {
    out.push({ invariant: 'I07', message: 'base amount has the wrong sign' });
  }
  if (!isCurrencyCode(expense.currency)) {
    out.push({ invariant: 'I11', message: `unknown currency ${expense.currency}` });
  }
  checkLines('shares', 'I04', expense.shares, expense, out);
  checkLines('payers', 'I05', expense.payers, expense, out);
  if (expense.shares.every((s) => s.amount === 0)) {
    out.push({ invariant: 'I04', message: 'no participant has a non-zero share' });
  }
  if (options.baseCurrency === expense.currency) {
    const lines = [...expense.payers, ...expense.shares];
    if (expense.base_amount !== expense.amount || lines.some((l) => l.base_amount !== l.amount)) {
      out.push({ invariant: 'I12', message: 'base amounts differ from amounts in base currency' });
    }
  }
  if (options.baseCurrency !== undefined) {
    out.push(...validateBaseMatchesRate(expense, options.baseCurrency));
  }
  const splitViolations = validateSplitInvariants(expense.split, expense.amount);
  out.push(...splitViolations);
  if (expense.amount !== 0 && splitViolations.length === 0) {
    if (expense.split.method === 'item') {
      out.push(...validateItemSplit(expense, expense.split, options.itemOutcome));
    } else out.push(...validateSharesMatchSplit(expense));
  }
  return out;
}

/**
 * I21 or SHARES_MATCH_SPLIT for an item split, from one breakdown (M5 review, U1): the same verdicts
 * as `isOpenReceipt`, then `validateOpenReceipt` or `validateSharesMatchSplit`.
 */
function validateItemSplit(
  expense: ExpenseCreatedPayload,
  split: Extract<Split, { method: 'item' }>,
  known: KnownItemShareOutcome | undefined,
): InvariantViolation[] {
  const outcome =
    known !== undefined && known.split === split && known.amount === expense.amount
      ? known.outcome
      : itemShareOutcome(expense.amount, split.inputs, { memberIds: splitMemberIds(split) });
  switch (outcome.kind) {
    case 'open':
      return openReceiptViolations(expense, outcome.receiptError);
    case 'invalid':
      return [
        {
          invariant: 'SHARES_MATCH_SPLIT',
          message: `split is invalid: ${outcome.error.message}`,
        },
      ];
    case 'counted':
      return sharesMismatch(expense, outcome.lines);
  }
}

/**
 * True for an open receipt (I21): an item split with an assignment issue (a line with no
 * member, or a member whose item subtotal is below 0). Malformed item inputs are not open: they
 * fail SHARES_MATCH_SPLIT.
 */
export function isOpenReceipt(split: Split): boolean {
  if (split.method !== 'item') return false;
  try {
    return itemAssignmentIssue(split.inputs) !== null;
  } catch (error) {
    if (error instanceof SplitError) return false;
    throw error;
  }
}

/**
 * Checks I21 for an open receipt: the receipt rules that do not depend on the assignment hold
 * (`openReceiptError`), and the shares are the payer lines, member by member, with the same
 * amounts and base amounts. So an open receipt adds 0 to every balance: it does not count until
 * every line has a member.
 */
export function validateOpenReceipt(expense: ExpenseCreatedPayload): InvariantViolation[] {
  if (expense.split.method !== 'item') return [];
  return openReceiptViolations(expense, openReceiptError(expense.amount, expense.split.inputs));
}

/** `validateOpenReceipt` with the receipt rule code already known. */
function openReceiptViolations(
  expense: ExpenseCreatedPayload,
  code: SplitErrorCode | null,
): InvariantViolation[] {
  if (code !== null) {
    return [{ invariant: 'I21', message: `open receipt breaks the receipt rules: ${code}` }];
  }
  const payers = new Map(expense.payers.map((p) => [p.member_id, p]));
  const same =
    expense.shares.length === expense.payers.length &&
    expense.shares.every((s) => {
      const p = payers.get(s.member_id);
      return p !== undefined && p.amount === s.amount && p.base_amount === s.base_amount;
    });
  if (same) return [];
  return [{ invariant: 'I21', message: 'the shares of an open receipt are not its payer lines' }];
}

/**
 * Checks SHARES_MATCH_SPLIT: the stored shares equal `computeShares` of the amount and split,
 * member by member, in any order. Only original amounts; base amounts come with the currency step.
 * Group membership (I06) is checked by the caller, and active periods never are (D14).
 */
export function validateSharesMatchSplit(expense: ExpenseCreatedPayload): InvariantViolation[] {
  let expected: { member_id: string; amount: number }[];
  try {
    expected = computeShares(expense.amount, expense.split, {
      memberIds: splitMemberIds(expense.split),
    });
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    return [{ invariant: 'SHARES_MATCH_SPLIT', message: `split is invalid: ${error.message}` }];
  }
  return sharesMismatch(expense, expected);
}

/** SHARES_MATCH_SPLIT: the stored shares against the expected lines, member by member. */
function sharesMismatch(
  expense: ExpenseCreatedPayload,
  expected: readonly { member_id: string; amount: number }[],
): InvariantViolation[] {
  const stored = new Map<string, number>(expense.shares.map((s) => [s.member_id, s.amount]));
  const wrong = expected.filter((e) => stored.get(e.member_id) !== e.amount);
  const extra = expense.shares.filter((s) => !expected.some((e) => e.member_id === s.member_id));
  if (wrong.length === 0 && extra.length === 0) return [];
  const parts = [
    ...wrong.map(
      (e) => `${e.member_id} ${String(stored.get(e.member_id) ?? 'missing')}, not ${e.amount}`,
    ),
    ...extra.map((s) => `${s.member_id} is not in the split`),
  ];
  return [
    {
      invariant: 'SHARES_MATCH_SPLIT',
      message: `shares do not match the ${expense.split.method} split: ${parts.join('; ')}`,
    },
  ];
}

function baseLinesMismatch(
  label: string,
  expense: ExpenseCreatedPayload,
  lines: readonly (Share | Payer)[],
): string | null {
  // Wrong sums are I04 or I05 already, and allocation needs a valid weight set.
  if (total(lines.map((l) => l.amount)) !== BigInt(expense.amount)) return null;
  if (total(lines.map((l) => l.base_amount)) !== BigInt(expense.base_amount)) return null;
  let expected;
  try {
    expected = allocateBaseLines(expense.amount, expense.base_amount, lines);
  } catch (error) {
    if (error instanceof FxError) return null;
    throw error;
  }
  const wrong = expected.filter((e, i) => at(lines, i).base_amount !== e.base_amount);
  if (wrong.length === 0) return null;
  const stored = new Map<string, number>(lines.map((l) => [l.member_id, l.base_amount]));
  const parts = wrong.map(
    (e) => `${e.member_id} ${String(stored.get(e.member_id))}, not ${e.base_amount}`,
  );
  return `${label} base amounts are not the allocation of the base amount: ${parts.join('; ')}`;
}

/**
 * The base amount rule of section 4.3 for one converted amount: the rate is a usable rate
 * (`parseRate`: positive, at most 10 significant digits, inside the schema rate limits); between
 * equal currencies it is 1 (the base amount itself is I12's); else
 * `baseAmount == convertMinor(amount, rate)`. Returns the problem, or null when the rule holds or
 * a currency is unknown (I11's). Shared by expenses and settlements (section 5.1).
 */
function baseAmountProblem(
  amount: number,
  currency: string,
  rateText: string,
  baseAmount: number,
  baseCurrency: string,
): string | null {
  if (!isCurrencyCode(currency) || !isCurrencyCode(baseCurrency)) return null;
  let rate: DecimalRate;
  try {
    rate = parseRate(rateText);
  } catch (error) {
    if (error instanceof FxError) return `rate is not usable: ${error.message}`;
    throw error;
  }
  if (currency === baseCurrency) {
    const one = rate.mantissa === 1n && rate.scale === 0;
    return one ? null : 'rate between equal currencies is not 1';
  }
  let expected: number;
  try {
    expected = convertMinor(amount, rate, currency, baseCurrency);
  } catch (error) {
    if (error instanceof FxError) return `amount cannot convert: ${error.message}`;
    throw error;
  }
  if (baseAmount !== expected) {
    return `base amount ${baseAmount} is not ${expected} at rate ${formatRate(rate)}`;
  }
  return null;
}

/**
 * Checks BASE_MATCHES_RATE (D11, 04 Algorithms section 4.3, I12): the stored rate is a usable
 * rate (`parseRate`: positive, at most 10 significant digits, inside the schema rate limits);
 * between equal currencies it is 1; else `base_amount == convertMinor(amount, rate)`, and the
 * payer and share base amounts are `allocate(base_amount)` in proportion to the original lines.
 * The rule is the same for every rate source: a provisional rate (D13) is stored on the expense
 * like the others, so its base values must follow from it until `expense.rate_confirmed`
 * replaces both. Between equal currencies the base values are I12's, so they are not repeated.
 * Unknown currencies are I11's and are skipped here.
 */
export function validateBaseMatchesRate(
  expense: ExpenseCreatedPayload,
  baseCurrency: string,
): InvariantViolation[] {
  const problem = baseAmountProblem(
    expense.amount,
    expense.currency,
    expense.rate,
    expense.base_amount,
    baseCurrency,
  );
  if (problem !== null) return [{ invariant: 'BASE_MATCHES_RATE', message: problem }];
  if (!isCurrencyCode(expense.currency) || !isCurrencyCode(baseCurrency)) return [];
  if (expense.currency === baseCurrency) return [];
  const out: InvariantViolation[] = [];
  for (const [label, lines] of [
    ['payers', expense.payers],
    ['shares', expense.shares],
  ] as const) {
    const message = baseLinesMismatch(label, expense, lines);
    if (message !== null) out.push({ invariant: 'BASE_MATCHES_RATE', message });
  }
  return out;
}

/**
 * Checks BASE_MATCHES_RATE for a settlement (04 Algorithms section 5.1: settlements convert as
 * in section 4): the same rule as an expense total, with no lines. A settlement in the base
 * currency has rate 1 (its base amount is I12's). Unknown currencies are skipped (I11).
 */
export function validateSettlementRate(
  settlement: Pick<SettlementCreatedPayload, 'amount' | 'currency' | 'rate' | 'base_amount'>,
  baseCurrency: string,
): InvariantViolation[] {
  const problem = baseAmountProblem(
    settlement.amount,
    settlement.currency,
    settlement.rate,
    settlement.base_amount,
    baseCurrency,
  );
  return problem === null ? [] : [{ invariant: 'BASE_MATCHES_RATE', message: problem }];
}

/** Checks I10: each leave date is on or after its join date, and periods do not overlap. */
export function validateMemberPeriods(periods: readonly MemberPeriod[]): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const sorted = [...periods].sort((a, b) => (a.join_date < b.join_date ? -1 : 1));
  sorted.forEach((p, i) => {
    if (p.leave_date !== null && p.leave_date < p.join_date) {
      out.push({ invariant: 'I10', message: `leave ${p.leave_date} before join ${p.join_date}` });
    }
    const next = sorted[i + 1];
    if (next !== undefined && (p.leave_date === null || p.leave_date >= next.join_date)) {
      out.push({ invariant: 'I10', message: `period from ${p.join_date} overlaps the next one` });
    }
  });
  return out;
}

/** Member IDs that a split names: participants, or item assignees and the service payer (I26). */
export function splitMemberIds(split: Split): string[] {
  if (split.method === 'item') return itemSplitMemberIds(split.inputs);
  return split.inputs.participants.map((p) => p.member_id);
}

/** Member IDs that an expense names in payers, shares, split, and items. */
export function expenseMemberIds(expense: ExpenseCreatedPayload): string[] {
  return [
    ...expense.payers.map((p) => p.member_id),
    ...expense.shares.map((s) => s.member_id),
    ...splitMemberIds(expense.split),
    ...expense.items.flatMap((i) => i.assignee_ids),
  ];
}
