import { BalanceError } from '../balance/errors';
import type { Balances, Transfer } from '../balance/types';
import { EXACT_MEMBER_LIMIT } from './constants';
import { exactTransfers } from './exact';
import { greedyCore, nonZeroEntries, sortTransfers } from './greedy';

/** Options for `simplifyDebts`. */
export interface SimplifyOptions {
  /**
   * Largest count of non-zero members for the exact method. Integer from 0 to 20; default 20.
   * A slow device can lower it to keep the DP short. Above it, greedy runs.
   */
  readonly maxExactMembers?: number;
}

/** Which method `simplifyDebts` uses: none for all-zero balances. */
export type SimplifyMethod = 'none' | 'exact' | 'greedy';

function exactLimit(options: SimplifyOptions): number {
  const limit = options.maxExactMembers ?? EXACT_MEMBER_LIMIT;
  if (!Number.isInteger(limit) || limit < 0 || limit > EXACT_MEMBER_LIMIT) {
    throw new BalanceError(
      'SIMPLIFY_OPTION_INVALID',
      `maxExactMembers must be an integer from 0 to ${EXACT_MEMBER_LIMIT}, got ${String(limit)}`,
    );
  }
  return limit;
}

/** Method that `simplifyDebts` picks for these balances (section 7.1). Validates the input. */
export function simplificationMethod(
  balances: Balances,
  options: SimplifyOptions = {},
): SimplifyMethod {
  const n = nonZeroEntries(balances).length;
  if (n === 0) return 'none';
  return n <= exactLimit(options) ? 'exact' : 'greedy';
}

/**
 * Suggested transfers that settle every balance (section 7, D16).
 * Exact minimum when the count of non-zero members is at most the limit, greedy above it.
 * Output is sorted by `from` ID, then `to` ID; every amount is > 0.
 * Throws `BALANCE_NOT_INTEGER`, `BALANCE_SUM_NOT_ZERO` or `SIMPLIFY_OPTION_INVALID`.
 */
export function simplifyDebts(balances: Balances, options: SimplifyOptions = {}): Transfer[] {
  const method = simplificationMethod(balances, options);
  if (method === 'none') return [];
  if (method === 'exact') return exactTransfers(balances);
  return sortTransfers(greedyCore(nonZeroEntries(balances)));
}
