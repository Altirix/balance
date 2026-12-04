import type { MemberId } from '@balance/schema';
import { allocate } from '../money/allocate';
import { SplitError } from './errors';
import { SPLIT_MIN_PAYERS } from './limits';
import type { PayerLine, SplitContext } from './types';
import {
  assertExpenseTotal,
  assertMembers,
  assertMinorAmount,
  canonicalLines,
  exactSum,
  hasSignOf,
  resolveContext,
} from './validate';

function assertPayerCount(count: number): void {
  if (count < SPLIT_MIN_PAYERS) throw new SplitError('NO_PAYERS', 'the expense has no payers');
}

/**
 * Validates payer lines (sections 2.3, 2.5, 2.6): known unique members, amounts with the sign
 * of `total` or 0, and an exact sum equal to `total`. Returns the lines in member ID order (G5).
 * A payer need not be a participant. Throws SplitError on invalid input.
 */
export function validatePayerLines<T extends PayerLine>(
  total: number,
  payers: readonly T[],
  context: SplitContext,
): T[] {
  assertExpenseTotal(total);
  assertPayerCount(payers.length);
  assertMembers(
    payers.map((p) => p.member_id),
    resolveContext(context),
    'payer',
  );
  for (const p of payers) {
    assertMinorAmount(p.amount, 'payer amount', p.member_id);
    if (!hasSignOf(p.amount, total)) {
      throw new SplitError(
        'SIGN_MISMATCH',
        `payer amount ${p.amount} of ${p.member_id} does not have the sign of ${total}`,
        p.member_id,
      );
    }
  }
  const sum = exactSum(payers.map((p) => p.amount));
  if (sum !== BigInt(total)) {
    throw new SplitError('PAYERS_SUM_MISMATCH', `payer amounts sum to ${sum}, not ${total}`);
  }
  return canonicalLines(payers);
}

/**
 * "Split equally among payers" (section 2.5): allocate() with weight 1 for each payer.
 * Returns payer lines that sum to `total`, in member ID order (G5). Throws SplitError.
 */
export function splitAmongPayers(
  total: number,
  payerIds: readonly MemberId[],
  context: SplitContext,
): PayerLine[] {
  assertExpenseTotal(total);
  assertPayerCount(payerIds.length);
  assertMembers(payerIds, resolveContext(context), 'payer');
  const parts = allocate(
    total,
    payerIds,
    payerIds.map(() => 1),
  );
  return canonicalLines(payerIds.map((id, i) => ({ member_id: id, amount: parts[i] as number })));
}
