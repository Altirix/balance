import { compareMemberIds } from '../money/allocate';
import { BalanceError } from './errors';
import type { Balances } from './types';

/** One member balance as a tuple: member ID, amount. */
export type BalanceEntry = readonly [string, number];

/**
 * Checks that every value is a safe integer and that the exact sum is 0.
 * Returns the entries sorted by member ID (R1, G5).
 */
export function sortedValidEntries(balances: Balances): BalanceEntry[] {
  let total = 0n;
  const entries: BalanceEntry[] = [];
  for (const [id, value] of balances) {
    if (!Number.isSafeInteger(value)) {
      throw new BalanceError('BALANCE_NOT_INTEGER', `balance of ${id} is ${String(value)}`);
    }
    total += BigInt(value);
    entries.push([id, value]);
  }
  if (total !== 0n) {
    throw new BalanceError('BALANCE_SUM_NOT_ZERO', `balances sum to ${total}`);
  }
  return entries.sort((a, b) => compareMemberIds(a[0], b[0]));
}

/** Converts exact per-member totals to a map in member ID order. Throws when a value is unsafe. */
export function toBalances(totals: ReadonlyMap<string, bigint>): Map<string, number> {
  const ids = [...totals.keys()].sort(compareMemberIds);
  const out = new Map<string, number>();
  for (const id of ids) {
    const value = totals.get(id) ?? 0n;
    const asNumber = Number(value);
    if (!Number.isSafeInteger(asNumber) || BigInt(asNumber) !== value) {
      throw new BalanceError('BALANCE_OUT_OF_RANGE', `balance of ${id} is ${value}`);
    }
    out.set(id, asNumber);
  }
  return out;
}
