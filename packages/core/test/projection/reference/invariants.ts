import {
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  type ExpenseCreatedPayload,
  type MemberPeriod,
  type Payer,
  type Share,
  type Split,
} from '@balance/schema';
import { isCurrencyCode } from '../../../src/money/currency';
import { validateBaseMatchesRate } from '../../../src/projection/invariants';
import { computeShares } from '../../../src/split/compute';
import { SplitError } from '../../../src/split/errors';
import { PERCENT_SPLIT_TOTAL } from './constants';
import { referenceReceipt, taxRuleViolation } from './item-split';
import type { InvariantViolation } from './errors';

/** Options for expense checks that need group context. */
export interface ExpenseInvariantOptions {
  /** Group base currency. When it equals the expense currency, base amounts equal amounts (I12). */
  readonly baseCurrency?: string;
}

function total(values: readonly number[]): bigint {
  return values.reduce((acc, v) => acc + BigInt(v), 0n);
}

function sameSignOrZero(value: number, reference: number): boolean {
  return value === 0 || value > 0 === reference > 0;
}

/**
 * Checks I15 (each percent 0 to 100% with sum 100%, each weight 0 or more with sum above 0)
 * and the exact-split sum (I04).
 */
export function validateSplitInvariants(split: Split, amount?: number): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  switch (split.method) {
    case 'percent': {
      for (const p of split.inputs.participants) {
        const bp = p.basis_points;
        if (!Number.isSafeInteger(bp) || bp < 0 || bp > PERCENT_SPLIT_TOTAL) {
          out.push({ invariant: 'I15', message: `percent of ${p.member_id} is not 0 to 10000` });
        }
      }
      if (out.length > 0) break;
      const sum = total(split.inputs.participants.map((p) => p.basis_points));
      if (sum !== BigInt(PERCENT_SPLIT_TOTAL)) {
        out.push({ invariant: 'I15', message: `percent inputs sum to ${sum}, not 10000` });
      }
      break;
    }
    case 'weight': {
      for (const p of split.inputs.participants) {
        if (!Number.isSafeInteger(p.thousandths) || p.thousandths < 0) {
          out.push({
            invariant: 'I15',
            message: `weight of ${p.member_id} is not an integer 0 or more`,
          });
        }
      }
      if (out.length > 0) break;
      const sum = total(split.inputs.participants.map((p) => p.thousandths));
      if (sum <= 0n) out.push({ invariant: 'I15', message: 'weights sum to 0' });
      break;
    }
    case 'exact': {
      const sum = total(split.inputs.participants.map((p) => p.amount));
      if (amount !== undefined && sum !== BigInt(amount)) {
        out.push({ invariant: 'I04', message: `exact inputs sum to ${sum}, not ${amount}` });
      }
      break;
    }
    case 'item': {
      // I24: receipt positions point at a kept picture and stay inside it. Never money.
      const pictures = split.inputs.receipt_pictures ?? [];
      const ids: string[] = [];
      for (const p of pictures) {
        if (ids.includes(p.attachment_id)) {
          out.push({ invariant: 'I24', message: 'receipt picture twice' });
        }
        ids.push(p.attachment_id);
      }
      if (pictures.length > 5) out.push({ invariant: 'I24', message: 'too many receipt pictures' });
      const places = split.inputs.items.flatMap((line) => [
        ...(line.position === undefined ? [] : [line.position]),
        ...(line.positions ?? []),
      ]);
      for (const place of places) {
        const boxes = [place.box];
        if (place.coupon !== undefined) boxes.push(place.coupon);
        const inPicture = place.picture >= 0 && place.picture < pictures.length;
        const boxesOk = boxes.every(
          (b) =>
            b.x0 >= 0 &&
            b.y0 >= 0 &&
            b.x1 <= 10_000 &&
            b.y1 <= 10_000 &&
            b.x0 < b.x1 &&
            b.y0 < b.y1,
        );
        if (!inPicture || !boxesOk) out.push({ invariant: 'I24', message: 'bad receipt position' });
      }
      // M5 review, U1: at most MAX_RECEIPT_ASSIGNEE_ENTRIES assignee entries over all lines.
      const entries = split.inputs.items.reduce((n, i) => n + i.assignees.length, 0);
      if (entries > MAX_RECEIPT_ASSIGNEE_ENTRIES) {
        out.push({ invariant: 'SHARES_MATCH_SPLIT', message: 'RECEIPT_TOO_LARGE' });
        break;
      }
      if (amount !== undefined) {
        const { items, discount, tax, tax_included, tip } = split.inputs;
        const receipt =
          total(items.map((i) => i.price)) - BigInt(discount) + BigInt(tax_included ? 0 : tax);
        const fees = split.inputs.fees?.map((f) => f.amount) ?? [split.inputs.service ?? 0];
        const sum = receipt + total(fees) + BigInt(tip);
        const expected = BigInt(Math.abs(amount));
        if (sum !== expected) {
          out.push({ invariant: 'I14', message: `receipt total ${sum} is not ${expected}` });
        }
      }
      // Tax groups (04 section 3.11): checked before any share.
      const taxRule = taxRuleViolation(split.inputs);
      if (taxRule !== null) out.push({ invariant: 'SHARES_MATCH_SPLIT', message: taxRule });
      break;
    }
    case 'equal':
      break;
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
 * and SHARES_MATCH_SPLIT.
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
    if (isOpenReceipt(expense.split)) out.push(...validateOpenReceipt(expense));
    else out.push(...validateSharesMatchSplit(expense));
  }
  return out;
}

/**
 * Open receipt (I21): an item split with a line that has no member (or weights that sum to 0), or
 * a member whose item subtotal or share is below 0. Written out plainly in `item-split.ts`.
 */
export function isOpenReceipt(split: Split): boolean {
  if (split.method !== 'item') return false;
  return referenceReceipt(split.inputs).open;
}

/** I21: receipt rules without the assignment, and shares equal to the payer lines. */
function validateOpenReceipt(expense: ExpenseCreatedPayload): InvariantViolation[] {
  if (expense.split.method !== 'item') return [];
  const { items, discount } = expense.split.inputs;
  const itemSum = total(items.map((i) => i.price));
  if (expense.amount <= 0 || itemSum <= 0n || BigInt(discount) > itemSum) {
    return [{ invariant: 'I21', message: 'open receipt breaks the receipt rules' }];
  }
  const shares = [...expense.shares].sort((a, b) => (a.member_id < b.member_id ? -1 : 1));
  const payers = [...expense.payers].sort((a, b) => (a.member_id < b.member_id ? -1 : 1));
  const same =
    shares.length === payers.length &&
    shares.every((s, i) => {
      const p = payers[i];
      return (
        p !== undefined &&
        p.member_id === s.member_id &&
        p.amount === s.amount &&
        p.base_amount === s.base_amount
      );
    });
  return same ? [] : [{ invariant: 'I21', message: 'shares of an open receipt are not payers' }];
}

/**
 * Checks SHARES_MATCH_SPLIT: the stored shares equal `computeShares` of the amount and split,
 * member by member, in any order. Only original amounts; base amounts come with the currency step.
 * Group membership (I06) is checked by the caller, and active periods never are (D14).
 */
function validateSharesMatchSplit(expense: ExpenseCreatedPayload): InvariantViolation[] {
  let expected: { member_id: string; amount: number }[];
  try {
    expected = computeShares(expense.amount, expense.split, {
      memberIds: splitMemberIds(expense.split),
    });
  } catch (error) {
    if (!(error instanceof SplitError)) throw error;
    return [{ invariant: 'SHARES_MATCH_SPLIT', message: `split is invalid: ${error.message}` }];
  }
  // The item split amounts come from the plain reference, not from `src`.
  if (expense.split.method === 'item') expected = referenceReceipt(expense.split.inputs).shares;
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

/** Member IDs that a split names: participants, or item assignees and each fee payer. */
export function splitMemberIds(split: Split): string[] {
  if (split.method === 'item') {
    const rules = split.inputs.fees?.map((f) => f.split) ?? [split.inputs.service_split];
    return [
      ...split.inputs.items.flatMap((i) => i.assignees.map((a) => a.member_id)),
      ...rules.flatMap((rule) => (rule?.mode === 'member' ? [rule.member_id] : [])),
    ];
  }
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
