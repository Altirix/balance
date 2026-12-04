import type { Balances, Transfer } from '../balance/types';
import { BalanceError } from '../balance/errors';
import { EXACT_MEMBER_LIMIT } from './constants';
import { greedyCore, nonZeroEntries, sortTransfers } from './greedy';

/**
 * Subset DP of section 7.3 on non-zero values in member ID order.
 * Returns the zero-sum subgroups as lists of indices; their count is the maximum k.
 * Ties pick the lowest index (R2): ascending scan with a strict `>`.
 */
export function zeroSumGroups(values: readonly number[]): number[][] {
  const n = values.length;
  if (n === 0) return [];
  if (n > EXACT_MEMBER_LIMIT) {
    throw new BalanceError('SIMPLIFY_LIMIT_EXCEEDED', `${n} members, limit ${EXACT_MEMBER_LIMIT}`);
  }
  const size = 1 << n;
  const full = size - 1;
  const big = values.map((v) => BigInt(v));

  // sum[mask] is exact in int64: |value| < 2^53 and n <= 20. Only the zero flag is kept for the DP.
  const sum = new BigInt64Array(size);
  const zero = new Uint8Array(size);
  zero[0] = 1;
  for (let mask = 1; mask < size; mask += 1) {
    const low = mask & -mask;
    const s = (sum[mask ^ low] as bigint) + (big[31 - Math.clz32(low)] as bigint);
    sum[mask] = s;
    zero[mask] = s === 0n ? 1 : 0;
  }

  const dp = new Uint8Array(size);
  const choice = new Uint8Array(size);
  for (let mask = 1; mask < size; mask += 1) {
    let best = -1;
    let pick = 0;
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      const low = rest & -rest;
      const value = dp[mask ^ low] as number;
      if (value > best) {
        best = value;
        pick = 31 - Math.clz32(low);
      }
    }
    dp[mask] = best + (zero[mask] as number);
    choice[mask] = pick;
  }

  const groups: number[][] = [];
  let current: number[] = [];
  let mask = full;
  while (mask !== 0) {
    const i = choice[mask] as number;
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
 * Minimum transfers (section 7.3): n - k, where k is the maximum count of zero-sum subgroups.
 * Greedy runs inside each subgroup; output is sorted by R4.
 * Throws `SIMPLIFY_LIMIT_EXCEEDED` above 20 non-zero members, and for invalid balances.
 */
export function exactTransfers(balances: Balances): Transfer[] {
  const entries = nonZeroEntries(balances);
  const groups = zeroSumGroups(entries.map(([, v]) => v));
  const transfers = groups.flatMap((group) =>
    greedyCore(
      [...group].sort((a, b) => a - b).map((i) => entries[i] as readonly [string, number]),
    ),
  );
  return sortTransfers(transfers);
}
