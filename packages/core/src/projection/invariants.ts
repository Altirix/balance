import {
  categoryById,
  isSeedCategory,
  MAX_RECEIPT_PICTURES,
  RECEIPT_BOX_SCALE,
  type ExpenseCreatedPayload,
  type MemberPeriod,
  type Payer,
  type Share,
  type SettlementCreatedPayload,
  type Split,
} from '@balance/schema';
import {
  allocateBaseLines,
  convertMinor,
  formatRate,
  FxError,
  parseRate,
  type DecimalRate,
} from '../fx';
import { at, ownEntry } from '../lookup';
import { isCurrencyCode } from '../money/currency';
import { stateRefundViolations } from '../refund/rules';
import { computeShares, itemShareOutcome, type ItemShareOutcome } from '../split/compute';
import { SplitError, type SplitErrorCode } from '../split/errors';
import {
  itemAssignmentIssue,
  itemSplitMemberIds,
  openReceiptError,
  receiptFees,
} from '../split/item';
import type { InvariantId, InvariantViolation } from './errors';
import { PERCENT_SPLIT_TOTAL, type ProjectionState } from './state';

/**
 * What `itemShareOutcome` gave for one item split at one amount, so a check reuses the breakdown
 * (M5 security review, U1). Used only for the very same split object and amount.
 */
export interface KnownItemShareOutcome {
  readonly split: Split;
  readonly amount: number;
  readonly outcome: ItemShareOutcome;
}

export interface ExpenseInvariantOptions {
  /** Group base currency. When it equals the expense currency, base amounts equal amounts (I12). */
  readonly baseCurrency?: string;
  readonly itemOutcome?: KnownItemShareOutcome;
}

function total(values: readonly number[]): bigint {
  return values.reduce((acc, v) => acc + BigInt(v), 0n);
}

function sameSignOrZero(value: number, reference: number): boolean {
  return value === 0 || value > 0 === reference > 0;
}

type SplitInputs<M extends Split['method']> = Extract<Split, { method: M }>['inputs'];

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

/** I15 (percents 0 to 100% summing to 100%, weights 0 or more summing above 0), exact sum I04. */
export function validateSplitInvariants(split: Split, amount?: number): InvariantViolation[] {
  switch (split.method) {
    case 'percent': {
      const { participants } = split.inputs;
      const bad = participants.filter(
        (p) =>
          !Number.isSafeInteger(p.basis_points) ||
          p.basis_points < 0 ||
          p.basis_points > PERCENT_SPLIT_TOTAL,
      );
      if (bad.length > 0) {
        return bad.map((p) => ({
          invariant: 'I15',
          message: `percent of ${p.member_id} is not 0 to 10000`,
        }));
      }
      const sum = total(participants.map((p) => p.basis_points));
      if (sum === BigInt(PERCENT_SPLIT_TOTAL)) return [];
      return [{ invariant: 'I15', message: `percent inputs sum to ${sum}, not 10000` }];
    }
    case 'weight': {
      const { participants } = split.inputs;
      const bad = participants.filter(
        (p) => !Number.isSafeInteger(p.thousandths) || p.thousandths < 0,
      );
      if (bad.length > 0) {
        return bad.map((p) => ({
          invariant: 'I15',
          message: `weight of ${p.member_id} is not an integer 0 or more`,
        }));
      }
      const sum = total(participants.map((p) => p.thousandths));
      return sum > 0n ? [] : [{ invariant: 'I15', message: 'weights sum to 0' }];
    }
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
 * I24 (02 Architecture 13.5): at most `MAX_RECEIPT_PICTURES` pictures, each attachment once, and
 * every line position names one with boxes inside it. The schema checks this too; the fold
 * checks again so a projection never holds a position that points nowhere.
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
 * The cross-field money rules of one expense: I04, I05, I07, I11, I12, I14, I15,
 * SHARES_MATCH_SPLIT, and BASE_MATCHES_RATE (with a base currency). Payer base amounts sum to
 * the base amount too, so balances sum to 0 (I17).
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

/** I21 or SHARES_MATCH_SPLIT of an item split from one breakdown (M5 review, U1). */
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
 * True for an open receipt (I21): an item split with a line without a member, or a member whose
 * item subtotal is below 0. Malformed inputs are not open: they fail SHARES_MATCH_SPLIT.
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
 * I21: an open receipt keeps the receipt rules that do not depend on the assignment, and its
 * shares are its payer lines, so it adds 0 to every balance until every line has a member.
 */
export function validateOpenReceipt(expense: ExpenseCreatedPayload): InvariantViolation[] {
  if (expense.split.method !== 'item') return [];
  return openReceiptViolations(expense, openReceiptError(expense.amount, expense.split.inputs));
}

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
 * SHARES_MATCH_SPLIT: the stored shares equal `computeShares`, member by member, in any order.
 * Original amounts only. Membership (I06) is the caller's; active periods never count (D14).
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

type RateFields = Pick<SettlementCreatedPayload, 'amount' | 'currency' | 'rate' | 'base_amount'>;

/**
 * The base amount rule of section 4.3: a usable rate (`parseRate`), 1 between equal currencies,
 * else `baseAmount == convertMinor(amount, rate)`. Null when it holds or a currency is unknown
 * (I11's).
 */
function baseAmountProblem(
  { amount, currency, rate: rateText, base_amount: baseAmount }: RateFields,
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
 * BASE_MATCHES_RATE (D11, section 4.3): the base amount rule, and the line base amounts are
 * `allocate(base_amount)` in proportion to the original lines. Every rate source alike: a
 * provisional rate (D13) holds until `expense.rate_confirmed` replaces it and the base values.
 */
export function validateBaseMatchesRate(
  expense: ExpenseCreatedPayload,
  baseCurrency: string,
): InvariantViolation[] {
  const problem = baseAmountProblem(expense, baseCurrency);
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

/** BASE_MATCHES_RATE for a settlement (section 5.1): the rule of an expense total. */
export function validateSettlementRate(
  settlement: RateFields,
  baseCurrency: string,
): InvariantViolation[] {
  const problem = baseAmountProblem(settlement, baseCurrency);
  return problem === null ? [] : [{ invariant: 'BASE_MATCHES_RATE', message: problem }];
}

/** I10: each leave date is on or after its join date, and periods do not overlap. */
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

/**
 * Why a custom category may not have this parent (D37, I27), checked in this order: it names
 * itself, the parent is unknown, the parent is a sub-category, or it has sub-categories itself.
 */
export type CategoryParentProblem = 'self' | 'unknown' | 'parent-is-sub' | 'has-children';

/** True when a custom category, archived or not, names `id` as its parent. Scans. */
export function hasSubcategories(state: Pick<ProjectionState, 'categories'>, id: string): boolean {
  return Object.values(state.categories).some((c) => c.data.parent_id === id);
}

/**
 * The problem with `parentId` as the parent of category `id`, or null. An archived parent is
 * allowed: two devices may archive a parent and add a sub-category offline, and the log must
 * still fold. A fold passes its O(1) `hasChildren`.
 */
export function categoryParentProblem(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
  parentId: string | undefined,
  hasChildren: (id: string) => boolean = (c) => hasSubcategories(state, c),
): CategoryParentProblem | null {
  if (parentId === undefined) return null;
  if (parentId === id) return 'self';
  if (isSeedCategory(parentId)) {
    if (categoryById(parentId).parent !== undefined) return 'parent-is-sub';
  } else {
    const parent = ownEntry(state.categories, parentId);
    if (parent === undefined) return 'unknown';
    if (parent.data.parent_id !== undefined) return 'parent-is-sub';
  }
  return hasChildren(id) ? 'has-children' : null;
}

/**
 * The invariants of a whole state: those of each record, I17 (base balances of live expenses sum
 * to 0; a settlement moves the same amount both ways), I22 (one budget per scope, amount above
 * 0), I27 and I29.
 */
export function validateStateInvariants(state: ProjectionState): InvariantViolation[] {
  const baseCurrency = state.group?.data.base_currency;
  const options = baseCurrency === undefined ? {} : { baseCurrency };
  const out: InvariantViolation[] = [];
  const add = (invariant: InvariantId, message: string) => out.push({ invariant, message });
  const missing = (ids: readonly string[]) =>
    ids.filter((id) => ownEntry(state.members, id) === undefined);
  for (const member of Object.values(state.members)) {
    out.push(...validateMemberPeriods(member.data.periods));
  }
  let balanceSum = 0n;
  for (const { id, data, deleted } of Object.values(state.expenses)) {
    out.push(...validateExpenseInvariants(data, options));
    for (const m of missing(expenseMemberIds(data)))
      add('I06', `expense ${id} names unknown member ${m}`);
    if (deleted) continue;
    balanceSum += total(data.payers.map((p) => p.base_amount));
    balanceSum -= total(data.shares.map((p) => p.base_amount));
  }
  for (const { id, data } of Object.values(state.settlements)) {
    const { from_member_id: from, to_member_id: to } = data;
    if (data.amount <= 0 || from === to) add('I08', `settlement ${id} amount or members`);
    for (const m of missing([from, to])) add('I06', `settlement ${id} names unknown ${m}`);
  }
  for (const { id, data } of Object.values(state.presets)) {
    for (const m of missing(splitMemberIds(data.split)))
      add('I06', `preset ${id} names unknown member ${m}`);
  }
  out.push(...budgetAndCategoryViolations(state));
  out.push(...stateRefundViolations(state));
  if (balanceSum !== 0n) add('I17', `balances sum to ${balanceSum}`);
  return out;
}

function budgetAndCategoryViolations(state: ProjectionState): InvariantViolation[] {
  const out: InvariantViolation[] = [];
  const scopes = new Set<string | null>();
  for (const { id, data } of Object.values(state.budgets)) {
    if (scopes.has(data.category_id))
      out.push({ invariant: 'I22', message: `budget ${id} shares its scope` });
    scopes.add(data.category_id);
    if (!Number.isSafeInteger(data.amount) || data.amount <= 0) {
      out.push({ invariant: 'I22', message: `budget ${id} amount is not above 0` });
    }
  }
  for (const { id, data } of Object.values(state.categories)) {
    const problem = categoryParentProblem(state, id, data.parent_id);
    if (problem !== null)
      out.push({ invariant: 'I27', message: `category ${id} parent: ${problem}` });
  }
  return out;
}
