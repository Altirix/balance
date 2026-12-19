import { at } from '../lookup';
import { BASIS_POINTS_TOTAL, MAX_WEIGHT_THOUSANDTHS } from '@balance/schema';
import { allocate } from '../money/allocate';
import { SplitError } from './errors';
import { itemShares } from './item';
import type { ResolvedSplitContext, ShareLine, SplitHandler, SplitHandlerRegistry } from './types';
import { assertMembers, assertMinorAmount, exactSum, hasSignOf } from './validate';

/** Checks the participant list that every non-item method shares (count and members). */
function assertParticipants(
  participants: readonly { member_id: ShareLine['member_id'] }[],
  context: ResolvedSplitContext,
): void {
  if (participants.length === 0) {
    throw new SplitError('NO_PARTICIPANTS', 'the split has no participants');
  }
  assertMembers(
    participants.map((p) => p.member_id),
    context,
    'participant',
  );
}

/** Calls allocate() and pairs each part with its member, in input order. */
function allocateLines<P extends { member_id: ShareLine['member_id'] }>(
  total: number,
  participants: readonly P[],
  weightOf: (p: P) => number,
): ShareLine[] {
  const ids = participants.map((p) => p.member_id);
  const parts = allocate(total, ids, participants.map(weightOf));
  return participants.map((p, i) => ({ member_id: p.member_id, amount: at(parts, i) }));
}

/** Equal split: weight 1 for each participant (section 2.2). */
export const equalShares: SplitHandler<'equal'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipants(participants, context);
  return allocateLines(total, participants, () => 1);
};

/** Exact split: the shares are the amounts. Each has the sign of the total or is 0 (section 2.2). */
export const exactShares: SplitHandler<'exact'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipants(participants, context);
  for (const p of participants) {
    assertMinorAmount(p.amount, 'exact amount', p.member_id);
    if (!hasSignOf(p.amount, total)) {
      throw new SplitError(
        'SIGN_MISMATCH',
        `exact amount ${p.amount} of ${p.member_id} does not have the sign of ${total}`,
        p.member_id,
      );
    }
  }
  const sum = exactSum(participants.map((p) => p.amount));
  if (sum !== BigInt(total)) {
    throw new SplitError('SHARES_SUM_MISMATCH', `exact amounts sum to ${sum}, not ${total}`);
  }
  return participants.map((p) => ({ member_id: p.member_id, amount: p.amount }));
};

/** Percent split: basis points 0 to 10000 each, sum 10000, used as weights (section 2.2). */
export const percentShares: SplitHandler<'percent'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipants(participants, context);
  for (const p of participants) {
    const bp = p.basis_points;
    if (!Number.isSafeInteger(bp) || bp < 0 || bp > BASIS_POINTS_TOTAL) {
      throw new SplitError(
        'PERCENT_OUT_OF_RANGE',
        `percent ${String(bp)} of ${p.member_id} is not an integer 0 to ${BASIS_POINTS_TOTAL}`,
        p.member_id,
      );
    }
  }
  const sum = exactSum(participants.map((p) => p.basis_points));
  if (sum !== BigInt(BASIS_POINTS_TOTAL)) {
    throw new SplitError(
      'PERCENT_SUM_MISMATCH',
      `percents sum to ${sum}, not ${BASIS_POINTS_TOTAL}`,
    );
  }
  return allocateLines(total, participants, (p) => p.basis_points);
};

/** Weight split: thousandths 0 to 1,000,000,000 each, sum above 0, used as weights (section 2.2). */
export const weightShares: SplitHandler<'weight'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipants(participants, context);
  for (const p of participants) {
    const w = p.thousandths;
    if (!Number.isSafeInteger(w) || w < 0 || w > MAX_WEIGHT_THOUSANDTHS) {
      throw new SplitError(
        'WEIGHT_OUT_OF_RANGE',
        `weight ${String(w)} of ${p.member_id} is not an integer 0 to ${MAX_WEIGHT_THOUSANDTHS}`,
        p.member_id,
      );
    }
  }
  if (exactSum(participants.map((p) => p.thousandths)) === 0n) {
    throw new SplitError('WEIGHT_SUM_ZERO', 'weights sum to 0');
  }
  return allocateLines(total, participants, (p) => p.thousandths);
};

/**
 * The handler for each split method. `computeShares()` looks the method up here.
 * A new method adds one entry; the dispatcher and its result checks stay as they are.
 */
export const SPLIT_HANDLERS: SplitHandlerRegistry = {
  equal: equalShares,
  exact: exactShares,
  percent: percentShares,
  weight: weightShares,
  item: itemShares,
};
