import { compareMemberIds } from '../money/allocate';
import { MONEY_MAX_ABS } from '../money/limits';
import { SplitError } from './errors';
import type { ResolvedSplitContext, SplitContext } from './types';

/** Builds the set of group member IDs once. */
export function resolveContext(context: SplitContext): ResolvedSplitContext {
  const ids = context.memberIds;
  return { memberIds: ids instanceof Set ? ids : new Set(ids) };
}

/** Throws MONEY_NOT_INTEGER or MONEY_OUT_OF_RANGE when `amount` is not valid minor units. */
export function assertMinorAmount(
  amount: number,
  what: string,
  memberId: string | null = null,
): void {
  if (!Number.isSafeInteger(amount)) {
    throw new SplitError(
      'MONEY_NOT_INTEGER',
      `${what} ${String(amount)} is not a safe integer`,
      memberId,
    );
  }
  if (Math.abs(amount) > MONEY_MAX_ABS) {
    throw new SplitError(
      'MONEY_OUT_OF_RANGE',
      `${what} ${amount} exceeds ${MONEY_MAX_ABS}`,
      memberId,
    );
  }
}

/** Throws unless `total` is a non-zero amount in range (section 2.3, EXPENSE_ZERO). */
export function assertExpenseTotal(total: number): void {
  assertMinorAmount(total, 'total');
  if (total === 0) throw new SplitError('EXPENSE_ZERO', 'expense total is 0');
}

/** True when `value` is 0 or has the sign of `total` (sections 2.3 and 2.6). */
export function hasSignOf(value: number, total: number): boolean {
  return value === 0 || value > 0 === total > 0;
}

/**
 * Throws DUPLICATE_MEMBER or UNKNOWN_MEMBER for a list of member IDs.
 * `kind` names the list in messages, such as "participant" or "payer".
 */
export function assertMembers(
  ids: readonly string[],
  context: ResolvedSplitContext,
  kind: string,
): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new SplitError('DUPLICATE_MEMBER', `${kind} ${id} appears twice`, id);
    seen.add(id);
    if (!context.memberIds.has(id)) {
      throw new SplitError('UNKNOWN_MEMBER', `${kind} ${id} is not a member of the group`, id);
    }
  }
}

/** Exact sum of integers with bigint. */
export function exactSum(values: readonly number[]): bigint {
  let sum = 0n;
  for (const value of values) sum += BigInt(value);
  return sum;
}

/** Returns a copy of `lines` in canonical member order (G5), with negative zero made 0. */
export function canonicalLines<T extends { member_id: string; amount: number }>(
  lines: readonly T[],
): T[] {
  return lines
    .map((line) => (Object.is(line.amount, -0) ? { ...line, amount: 0 } : line))
    .sort((a, b) => compareMemberIds(a.member_id, b.member_id));
}
