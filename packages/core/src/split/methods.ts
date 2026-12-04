import { allocate } from '../money/allocate';
import { SplitError } from './errors';
import {
  SPLIT_MIN_PARTICIPANTS,
  SPLIT_PERCENT_MAX_BP,
  SPLIT_PERCENT_TOTAL_BP,
  SPLIT_WEIGHT_MAX_THOUSANDTHS,
} from './limits';
import type { ShareLine, SplitHandler } from './types';
import { assertMembers, assertMinorAmount, exactSum, hasSignOf } from './validate';

function assertParticipantCount(count: number): void {
  if (count < SPLIT_MIN_PARTICIPANTS) {
    throw new SplitError('NO_PARTICIPANTS', 'the split has no participants');
  }
}

/** Calls allocate() and pairs each part with its member, in input order. */
function allocateLines<P extends { member_id: ShareLine['member_id'] }>(
  total: number,
  participants: readonly P[],
  weightOf: (p: P) => number,
): ShareLine[] {
  const ids = participants.map((p) => p.member_id);
  const parts = allocate(total, ids, participants.map(weightOf));
  return participants.map((p, i) => ({ member_id: p.member_id, amount: parts[i] as number }));
}

/** Equal split: weight 1 for each participant (section 2.2). */
export const equalShares: SplitHandler<'equal'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipantCount(participants.length);
  assertMembers(
    participants.map((p) => p.member_id),
    context,
    'participant',
  );
  return allocateLines(total, participants, () => 1);
};

/** Exact split: the shares are the amounts. Each has the sign of the total or is 0 (section 2.2). */
export const exactShares: SplitHandler<'exact'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipantCount(participants.length);
  assertMembers(
    participants.map((p) => p.member_id),
    context,
    'participant',
  );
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
  assertParticipantCount(participants.length);
  assertMembers(
    participants.map((p) => p.member_id),
    context,
    'participant',
  );
  for (const p of participants) {
    const bp = p.basis_points;
    if (!Number.isSafeInteger(bp) || bp < 0 || bp > SPLIT_PERCENT_MAX_BP) {
      throw new SplitError(
        'PERCENT_OUT_OF_RANGE',
        `percent ${String(bp)} of ${p.member_id} is not an integer 0 to ${SPLIT_PERCENT_MAX_BP}`,
        p.member_id,
      );
    }
  }
  const sum = exactSum(participants.map((p) => p.basis_points));
  if (sum !== BigInt(SPLIT_PERCENT_TOTAL_BP)) {
    throw new SplitError(
      'PERCENT_SUM_MISMATCH',
      `percents sum to ${sum}, not ${SPLIT_PERCENT_TOTAL_BP}`,
    );
  }
  return allocateLines(total, participants, (p) => p.basis_points);
};

/** Weight split: thousandths 0 to 1,000,000,000 each, sum above 0, used as weights (section 2.2). */
export const weightShares: SplitHandler<'weight'> = (total, inputs, context) => {
  const { participants } = inputs;
  assertParticipantCount(participants.length);
  assertMembers(
    participants.map((p) => p.member_id),
    context,
    'participant',
  );
  for (const p of participants) {
    const w = p.thousandths;
    if (!Number.isSafeInteger(w) || w < 0 || w > SPLIT_WEIGHT_MAX_THOUSANDTHS) {
      throw new SplitError(
        'WEIGHT_OUT_OF_RANGE',
        `weight ${String(w)} of ${p.member_id} is not an integer 0 to ${SPLIT_WEIGHT_MAX_THOUSANDTHS}`,
        p.member_id,
      );
    }
  }
  if (exactSum(participants.map((p) => p.thousandths)) === 0n) {
    throw new SplitError('WEIGHT_SUM_ZERO', 'weights sum to 0');
  }
  return allocateLines(total, participants, (p) => p.thousandths);
};
