import { MAX_MINOR_AMOUNT } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import { SplitError, type SplitErrorCode } from './errors';
import type { ResolvedSplitContext, SplitContext } from './types';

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
  if (Math.abs(amount) > MAX_MINOR_AMOUNT) {
    throw new SplitError(
      'MONEY_OUT_OF_RANGE',
      `${what} ${amount} exceeds ${MAX_MINOR_AMOUNT}`,
      memberId,
    );
  }
}

/** Throws unless `total` is a non-zero amount in range (section 2.3). */
export function assertExpenseTotal(total: number): void {
  assertMinorAmount(total, 'total');
  if (total === 0) throw new SplitError('EXPENSE_ZERO', 'expense total is 0');
}

/**
 * Each line is valid minor units with the sign of `total` or 0 (sections 2.3, 2.6). With
 * `sumCode`, the lines must also sum exactly to `total`.
 */
export function assertSignedLines(
  lines: readonly { member_id: string; amount: number }[],
  total: number,
  what: string,
  sumCode?: SplitErrorCode,
): void {
  for (const line of lines) {
    assertMinorAmount(line.amount, what, line.member_id);
    if (line.amount !== 0 && line.amount > 0 !== total > 0) {
      throw new SplitError(
        'SIGN_MISMATCH',
        `${what} ${line.amount} of ${line.member_id} does not have the sign of ${total}`,
        line.member_id,
      );
    }
  }
  if (sumCode === undefined) return;
  const sum = exactSum(lines.map((l) => l.amount));
  if (sum !== BigInt(total)) {
    throw new SplitError(sumCode, `${what}s sum to ${sum}, not ${total}`);
  }
}

/** Throws DUPLICATE_MEMBER or UNKNOWN_MEMBER; `kind` names the list in messages. */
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

export function exactSum(values: readonly number[]): bigint {
  let sum = 0n;
  for (const value of values) sum += BigInt(value);
  return sum;
}

/** A copy of `lines` in canonical member order (G5), with negative zero made 0. */
export function canonicalLines<T extends { member_id: string; amount: number }>(
  lines: readonly T[],
): T[] {
  return lines
    .map((line) => (Object.is(line.amount, -0) ? { ...line, amount: 0 } : line))
    .sort((a, b) => compareMemberIds(a.member_id, b.member_id));
}
