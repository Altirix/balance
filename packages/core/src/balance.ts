import { at } from './lookup';
import { compareMemberIds } from './money/allocate';
import { CodedError } from './money/errors';
import type { CountedMark } from './counted';
import type { ProjectionState } from './projection/state';

/*
 * Balances (claude/04-algorithms.md section 5) and the suggested transfers that settle them
 * (section 7). A balance is in base-currency minor units: + is owed, - owes. Maps that this file
 * returns iterate in member ID order (G5).
 */

export type BalanceErrorCode =
  | 'BALANCE_INVARIANT'
  | 'BALANCE_OUT_OF_RANGE'
  | 'BALANCE_NOT_INTEGER'
  | 'BALANCE_SUM_NOT_ZERO'
  | 'TRANSFER_INVALID'
  | 'SIMPLIFY_LIMIT_EXCEEDED'
  | 'SIMPLIFY_OPTION_INVALID';

export class BalanceError extends CodedError<BalanceErrorCode> {
  override name = 'BalanceError';
}

export type Balances = ReadonlyMap<string, number>;

/** A payment from `from` to `to`; `amount` is an integer > 0 in base minor units. */
export interface Transfer {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
}

/** Only a counted state (`countedState`): an upcoming expense must not move a balance. */
export type BalanceSource = Pick<ProjectionState, 'members' | 'expenses' | 'settlements'> &
  CountedMark;

/** Largest count of non-zero members for the exact method (D16): 2^20 table entries. */
export const EXACT_MEMBER_LIMIT = 20;

export type SimplifyMethod = 'none' | 'exact' | 'greedy';

export interface SimplifyOptions {
  /** Integer from 0 to 20 (default 20). Above it, greedy runs; a slow device can lower it. */
  readonly maxExactMembers?: number;
}

type Entry = readonly [string, number];

/** Exact totals to a map in member ID order. Throws when a value is not a safe integer. */
export function toBalances(totals: ReadonlyMap<string, bigint>): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of [...totals.keys()].sort(compareMemberIds)) {
    const value = totals.get(id) ?? 0n;
    const asNumber = Number(value);
    if (!Number.isSafeInteger(asNumber) || BigInt(asNumber) !== value) {
      throw new BalanceError('BALANCE_OUT_OF_RANGE', `balance of ${id} is ${value}`);
    }
    out.set(id, asNumber);
  }
  return out;
}

/** Entries in member ID order (R1), after checking safe integers that sum to exactly 0. */
function validEntries(balances: Balances): Entry[] {
  let total = 0n;
  for (const [id, value] of balances) {
    if (!Number.isSafeInteger(value)) {
      throw new BalanceError('BALANCE_NOT_INTEGER', `balance of ${id} is ${String(value)}`);
    }
    total += BigInt(value);
  }
  if (total !== 0n) throw new BalanceError('BALANCE_SUM_NOT_ZERO', `balances sum to ${total}`);
  return [...balances].sort((a, b) => compareMemberIds(a[0], b[0]));
}

function add(totals: Map<string, bigint>, id: string, delta: number): void {
  totals.set(id, (totals.get(id) ?? 0n) + BigInt(delta));
}

/**
 * Calls `visit` with each change to a balance: payers up and shares down of non-deleted
 * expenses, `from` up and `to` down of non-deleted settlements. Stops when `visit` says false.
 */
function eachChange(state: BalanceSource, visit: (id: string, delta: number) => boolean): boolean {
  for (const { deleted, data } of Object.values(state.expenses)) {
    if (deleted) continue;
    for (const payer of data.payers) if (!visit(payer.member_id, payer.base_amount)) return false;
    for (const share of data.shares) if (!visit(share.member_id, -share.base_amount)) return false;
  }
  for (const { deleted, data } of Object.values(state.settlements)) {
    if (deleted) continue;
    if (!visit(data.from_member_id, data.base_amount)) return false;
    if (!visit(data.to_member_id, -data.base_amount)) return false;
  }
  return true;
}

/**
 * The totals in plain numbers, or null as soon as an amount or a running total is not a safe
 * integer (then the exact path decides). Sums of safe integers that stay safe are exact, so
 * this gives the same totals as BigInt, without a BigInt for every share.
 */
function numberTotals(state: BalanceSource): Map<string, bigint> | null {
  const totals = new Map<string, number>(Object.keys(state.members).map((id) => [id, 0]));
  const safe = eachChange(state, (id, delta) => {
    const next = (totals.get(id) ?? 0) + delta;
    totals.set(id, next);
    return Number.isSafeInteger(delta) && Number.isSafeInteger(next);
  });
  if (!safe) return null;
  return new Map([...totals].map(([id, value]) => [id, BigInt(value)]));
}

/**
 * Balance of every member, archived ones too (section 5.1): payers minus shares of non-deleted
 * expenses, and non-deleted settlements (`from` up, `to` down). Throws `BALANCE_INVARIANT` when
 * the total is not exactly 0.
 */
export function computeBalances(state: BalanceSource): Balances {
  let totals = numberTotals(state);
  if (totals === null) {
    const exact = new Map<string, bigint>(Object.keys(state.members).map((id) => [id, 0n]));
    eachChange(state, (id, delta) => {
      add(exact, id, delta);
      return true;
    });
    totals = exact;
  }
  let sum = 0n;
  for (const value of totals.values()) sum += value;
  if (sum !== 0n) throw new BalanceError('BALANCE_INVARIANT', `balances sum to ${sum}, not 0`);
  return toBalances(totals);
}

function checkAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new BalanceError('TRANSFER_INVALID', `amount ${String(amount)} is not an integer > 0`);
  }
}

/**
 * Balances after the payments (section 5.2), for "after this payment". Each payment needs known,
 * distinct members and an integer amount > 0. Over-payments are allowed and flip signs.
 */
export function applyTransfers(balances: Balances, transfers: readonly Transfer[]): Balances {
  const totals = new Map(validEntries(balances).map(([id, v]) => [id, BigInt(v)]));
  for (const t of transfers) {
    checkAmount(t.amount);
    if (t.from === t.to) throw new BalanceError('TRANSFER_INVALID', `${t.from} pays itself`);
    for (const id of [t.from, t.to]) {
      if (!balances.has(id)) throw new BalanceError('TRANSFER_INVALID', `unknown member ${id}`);
    }
    add(totals, t.from, t.amount);
    add(totals, t.to, -t.amount);
  }
  return toBalances(totals);
}

export interface OverpaymentCheck {
  /** The amount is more than `from` owes. */
  readonly fromOverpays: boolean;
  /** The amount is more than `to` is owed. */
  readonly toOverpaid: boolean;
}

/** Whether one planned payment over-pays (section 5.2); still allowed. Missing members are 0. */
export function checkOverpayment(balances: Balances, payment: Transfer): OverpaymentCheck {
  checkAmount(payment.amount);
  const x = BigInt(payment.amount);
  return {
    fromOverpays: x > -BigInt(balances.get(payment.from) ?? 0),
    toOverpaid: x > BigInt(balances.get(payment.to) ?? 0),
  };
}

function sortTransfers(transfers: readonly Transfer[]): Transfer[] {
  return [...transfers].sort(
    (a, b) => compareMemberIds(a.from, b.from) || compareMemberIds(a.to, b.to),
  );
}

function nonZero(balances: Balances): Entry[] {
  return validEntries(balances).filter(([, v]) => v !== 0);
}

/**
 * Greedy core (section 7.4) on zero-sum entries in member ID order: the largest debtor pays the
 * largest creditor; ties go to the lowest ID (R3) through the ascending scan with strict `>`.
 */
function greedyCore(entries: readonly Entry[]): Transfer[] {
  const b = entries.map(([, v]) => v);
  const out: Transfer[] = [];
  for (;;) {
    // Stryker disable all: the balances sum to 0, so a creditor exists whenever a debtor does and
    // the largest of each always wins this scan; looser tests here pick the same c and d.
    let c = -1;
    let d = -1;
    for (let i = 0; i < b.length; i += 1) {
      const v = at(b, i);
      if (v > 0 && (c < 0 || v > at(b, c))) c = i;
      if (v < 0 && (d < 0 || v < at(b, d))) d = i;
    }
    // Stryker restore all
    if (c < 0 || d < 0) return out;
    const x = Math.min(at(b, c), -at(b, d));
    out.push({ from: at(entries, d)[0], to: at(entries, c)[0], amount: x });
    b[c] = at(b, c) - x;
    b[d] = at(b, d) + x;
  }
}

/** Greedy transfers (section 7.4): at most n - 1, sorted by `from` then `to` (R4). */
export function greedyTransfers(balances: Balances): Transfer[] {
  return sortTransfers(greedyCore(nonZero(balances)));
}

/**
 * Subset DP of section 7.3 on the non-zero values: the largest count of zero-sum subgroups, as
 * lists of indices. Ties pick the lowest index (R2): ascending scan with a strict `>`.
 */
function zeroSumGroups(values: readonly number[]): number[][] {
  const n = values.length;
  if (n > EXACT_MEMBER_LIMIT) {
    throw new BalanceError('SIMPLIFY_LIMIT_EXCEEDED', `${n} members, limit ${EXACT_MEMBER_LIMIT}`);
  }
  const size = 1 << n;
  const big = values.map((v) => BigInt(v));
  // sum[mask] is exact in int64: |value| < 2^53 and n <= 20. Only the zero flag feeds the DP.
  const sum = new BigInt64Array(size);
  const zero = new Uint8Array(size);
  const dp = new Uint8Array(size);
  const choice = new Uint8Array(size);
  zero[0] = 1;
  for (let mask = 1; mask < size; mask += 1) {
    const low = mask & -mask;
    sum[mask] = at(sum, mask ^ low) + at(big, 31 - Math.clz32(low));
    zero[mask] = sum[mask] === 0n ? 1 : 0;
    let best = -1;
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      const bit = rest & -rest;
      if (at(dp, mask ^ bit) > best) {
        best = at(dp, mask ^ bit);
        choice[mask] = 31 - Math.clz32(bit);
      }
    }
    dp[mask] = best + at(zero, mask);
  }
  const groups: number[][] = [];
  let current: number[] = [];
  for (let mask = size - 1; mask !== 0;) {
    const i = at(choice, mask);
    current.push(i);
    mask ^= 1 << i;
    if (zero[mask] === 1) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

/**
 * Minimum transfers (section 7.3): n - k for the largest count k of zero-sum subgroups, greedy
 * inside each. Throws `SIMPLIFY_LIMIT_EXCEEDED` above 20 non-zero members.
 */
export function exactTransfers(balances: Balances): Transfer[] {
  const entries = nonZero(balances);
  const groups = zeroSumGroups(entries.map(([, v]) => v));
  return sortTransfers(
    groups.flatMap((g) => greedyCore([...g].sort((a, b) => a - b).map((i) => at(entries, i)))),
  );
}

/** The method `simplifyDebts` uses (section 7.1). Validates the input. */
export function simplificationMethod(
  balances: Balances,
  options: SimplifyOptions = {},
): SimplifyMethod {
  const n = nonZero(balances).length;
  if (n === 0) return 'none';
  const limit = options.maxExactMembers ?? EXACT_MEMBER_LIMIT;
  if (!Number.isInteger(limit) || limit < 0 || limit > EXACT_MEMBER_LIMIT) {
    throw new BalanceError(
      'SIMPLIFY_OPTION_INVALID',
      `maxExactMembers must be an integer from 0 to ${EXACT_MEMBER_LIMIT}, got ${String(limit)}`,
    );
  }
  return n <= limit ? 'exact' : 'greedy';
}

/**
 * Suggested transfers that settle every balance (section 7, D16): the exact minimum up to the
 * member limit, greedy above it. Sorted by `from` then `to`; every amount is > 0.
 */
export function simplifyDebts(balances: Balances, options: SimplifyOptions = {}): Transfer[] {
  const method = simplificationMethod(balances, options);
  if (method === 'none') return [];
  return method === 'exact' ? exactTransfers(balances) : greedyTransfers(balances);
}
