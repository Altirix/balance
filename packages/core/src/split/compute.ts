import { at } from '../lookup';
import {
  BASIS_POINTS_TOTAL,
  MAX_WEIGHT_THOUSANDTHS,
  type MemberId,
  type Split,
  type SplitMethod,
} from '@balance/schema';
import { allocate } from '../money/allocate';
import { SplitError, type SplitErrorCode } from './errors';
import { itemShares, itemSplitFacts, type ItemAssignmentIssue, type ItemSplitInputs } from './item';
import type {
  PayerLine,
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandler,
  SplitHandlerRegistry,
  SplitInputsByMethod,
} from './types';
import {
  assertExpenseTotal,
  assertMembers,
  assertSignedLines,
  canonicalLines,
  exactSum,
  resolveContext,
} from './validate';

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

/** allocate() with each part paired with its member, in input order. */
function allocateLines<P extends { member_id: ShareLine['member_id'] }>(
  total: number,
  participants: readonly P[],
  weightOf: (p: P) => number,
): ShareLine[] {
  const ids = participants.map((p) => p.member_id);
  const parts = allocate(total, ids, participants.map(weightOf));
  return participants.map((p, i) => ({ member_id: p.member_id, amount: at(parts, i) }));
}

/** Throws `code` unless each value is a safe integer from 0 to `max`. */
function assertScaled<P extends { member_id: string }>(
  participants: readonly P[],
  valueOf: (p: P) => number,
  max: number,
  code: SplitErrorCode,
  what: string,
): void {
  for (const p of participants) {
    const value = valueOf(p);
    if (!Number.isSafeInteger(value) || value < 0 || value > max) {
      throw new SplitError(
        code,
        `${what} ${String(value)} of ${p.member_id} is not an integer 0 to ${max}`,
        p.member_id,
      );
    }
  }
}

/** Section 2.2: weight 1 for each participant. */
export const equalShares: SplitHandler<'equal'> = (total, { participants }, context) => {
  assertParticipants(participants, context);
  return allocateLines(total, participants, () => 1);
};

/** Section 2.2: the shares are the amounts, each with the sign of the total or 0. */
export const exactShares: SplitHandler<'exact'> = (total, { participants }, context) => {
  assertParticipants(participants, context);
  assertSignedLines(participants, total, 'exact amount', 'SHARES_SUM_MISMATCH');
  return participants.map((p) => ({ member_id: p.member_id, amount: p.amount }));
};

/** Section 2.2: basis points 0 to 10000 each, sum 10000, used as weights. */
export const percentShares: SplitHandler<'percent'> = (total, { participants }, context) => {
  assertParticipants(participants, context);
  const bp = (p: (typeof participants)[number]) => p.basis_points;
  assertScaled(participants, bp, BASIS_POINTS_TOTAL, 'PERCENT_OUT_OF_RANGE', 'percent');
  const sum = exactSum(participants.map(bp));
  if (sum !== BigInt(BASIS_POINTS_TOTAL)) {
    throw new SplitError(
      'PERCENT_SUM_MISMATCH',
      `percents sum to ${sum}, not ${BASIS_POINTS_TOTAL}`,
    );
  }
  return allocateLines(total, participants, bp);
};

/** Section 2.2: thousandths 0 to 1,000,000,000 each, sum above 0, used as weights. */
export const weightShares: SplitHandler<'weight'> = (total, { participants }, context) => {
  assertParticipants(participants, context);
  const w = (p: (typeof participants)[number]) => p.thousandths;
  assertScaled(participants, w, MAX_WEIGHT_THOUSANDTHS, 'WEIGHT_OUT_OF_RANGE', 'weight');
  if (exactSum(participants.map(w)) === 0n) {
    throw new SplitError('WEIGHT_SUM_ZERO', 'weights sum to 0');
  }
  return allocateLines(total, participants, w);
};

/** The handler of each method: a new method adds one entry, the result checks stay. */
export const SPLIT_HANDLERS: SplitHandlerRegistry = {
  equal: equalShares,
  exact: exactShares,
  percent: percentShares,
  weight: weightShares,
  item: itemShares,
};

function assertPayers(total: number, payerIds: readonly string[], context: SplitContext): void {
  assertExpenseTotal(total);
  if (payerIds.length === 0) throw new SplitError('NO_PAYERS', 'the expense has no payers');
  assertMembers(payerIds, resolveContext(context), 'payer');
}

/**
 * Payer lines (sections 2.3, 2.5, 2.6): known unique members, amounts with the sign of `total`
 * or 0, summing exactly to `total`. A payer need not be a participant. Member ID order (G5).
 */
export function validatePayerLines<T extends PayerLine>(
  total: number,
  payers: readonly T[],
  context: SplitContext,
): T[] {
  assertPayers(
    total,
    payers.map((p) => p.member_id),
    context,
  );
  assertSignedLines(payers, total, 'payer amount', 'PAYERS_SUM_MISMATCH');
  return canonicalLines(payers);
}

/** "Split equally among payers" (section 2.5), in member ID order (G5). */
export function splitAmongPayers(
  total: number,
  payerIds: readonly MemberId[],
  context: SplitContext,
): PayerLine[] {
  assertPayers(total, payerIds, context);
  const parts = allocate(
    total,
    payerIds,
    payerIds.map(() => 1),
  );
  return canonicalLines(payerIds.map((id, i) => ({ member_id: id, amount: at(parts, i) })));
}

function isSplitMethod(method: unknown, registry: SplitHandlerRegistry): method is SplitMethod {
  return typeof method === 'string' && Object.hasOwn(registry, method);
}

/** Generic, so the handler and the inputs match. */
function runHandler<M extends SplitMethod>(
  registry: SplitHandlerRegistry,
  method: M,
  inputs: SplitInputsByMethod[M],
  total: number,
  context: ResolvedSplitContext,
): ShareLine[] {
  return registry[method](total, inputs, context);
}

/** Section 2.3 on a handler's result, so every method keeps the same guarantees. */
function assertShareLines(
  total: number,
  lines: readonly ShareLine[],
  context: ResolvedSplitContext,
): void {
  assertMembers(
    lines.map((l) => l.member_id),
    context,
    'participant',
  );
  assertSignedLines(lines, total, 'share');
  if (!lines.some((l) => l.amount !== 0)) {
    throw new SplitError('NO_PARTICIPANTS', 'no participant has a non-zero share');
  }
  const sum = exactSum(lines.map((l) => l.amount));
  if (sum !== BigInt(total)) {
    throw new SplitError('SHARES_SUM_MISMATCH', `shares sum to ${sum}, not ${total}`);
  }
}

/**
 * The shares of an expense in original minor units (sections 2.2, 2.3, 2.6, D10), summing exactly
 * to `total`; a negative total mirrors the positive result. One line per participant row, zero
 * shares included, in member ID order (G5). `registry` is for tests.
 */
export function computeShares(
  total: number,
  split: Split,
  context: SplitContext,
  registry: SplitHandlerRegistry = SPLIT_HANDLERS,
): ShareLine[] {
  assertExpenseTotal(total);
  const method: string = split.method;
  if (!isSplitMethod(method, registry)) {
    throw new SplitError('METHOD_UNKNOWN', `unknown split method ${method}`);
  }
  const resolved = resolveContext(context);
  const lines = runHandler(registry, method, split.inputs, total, resolved);
  assertShareLines(total, lines, resolved);
  return canonicalLines(lines);
}

/**
 * What the fold learns of an item split at one total (M5 review, U1): an open receipt (I21) with
 * its broken receipt rule, the lines `computeShares` gives, or the SplitError it throws.
 */
export type ItemShareOutcome =
  | {
      readonly kind: 'open';
      readonly issue: ItemAssignmentIssue;
      readonly receiptError: SplitErrorCode | null;
    }
  | { readonly kind: 'counted'; readonly lines: ShareLine[] }
  | { readonly kind: 'invalid'; readonly error: SplitError };

function caught(error: unknown): ItemShareOutcome {
  if (!(error instanceof SplitError)) throw error;
  return { kind: 'invalid', error };
}

/**
 * `isOpenReceipt`, `openReceiptError` and `computeShares` of one item split at one total, from one
 * breakdown in place of three (M5 review, U1).
 */
export function itemShareOutcome(
  total: number,
  inputs: ItemSplitInputs,
  context: SplitContext,
): ItemShareOutcome {
  const resolved = resolveContext(context);
  let facts;
  try {
    facts = itemSplitFacts(total, inputs, resolved);
  } catch (error) {
    // Malformed: not open. `computeShares` checks the total before the split.
    try {
      assertExpenseTotal(total);
    } catch (totalError) {
      return caught(totalError);
    }
    return caught(error);
  }
  if (facts.issue !== null) {
    return { kind: 'open', issue: facts.issue, receiptError: facts.receiptError?.code ?? null };
  }
  try {
    assertExpenseTotal(total);
    if (facts.receiptError !== null) throw facts.receiptError;
    const lines = facts.members ?? [];
    assertShareLines(total, lines, resolved);
    return { kind: 'counted', lines: canonicalLines(lines) };
  } catch (error) {
    return caught(error);
  }
}
