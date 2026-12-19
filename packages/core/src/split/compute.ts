import type { Split, SplitMethod } from '@balance/schema';
import { SplitError, type SplitErrorCode } from './errors';
import { itemSplitFacts, type ItemAssignmentIssue, type ItemSplitInputs } from './item';
import { SPLIT_HANDLERS } from './methods';
import type {
  ResolvedSplitContext,
  ShareLine,
  SplitContext,
  SplitHandlerRegistry,
  SplitInputsByMethod,
} from './types';
import {
  assertExpenseTotal,
  assertMembers,
  assertMinorAmount,
  canonicalLines,
  exactSum,
  hasSignOf,
  resolveContext,
} from './validate';

function isSplitMethod(method: unknown, registry: SplitHandlerRegistry): method is SplitMethod {
  return typeof method === 'string' && Object.hasOwn(registry, method);
}

/** The handler of `method` on its inputs. Generic, so the handler and the inputs match. */
function runHandler<M extends SplitMethod>(
  registry: SplitHandlerRegistry,
  method: M,
  inputs: SplitInputsByMethod[M],
  total: number,
  context: ResolvedSplitContext,
): ShareLine[] {
  return registry[method](total, inputs, context);
}

/** Checks a handler result against section 2.3, so every method keeps the same guarantees. */
function assertShareLines(
  total: number,
  lines: readonly ShareLine[],
  context: ReturnType<typeof resolveContext>,
): void {
  assertMembers(
    lines.map((l) => l.member_id),
    context,
    'participant',
  );
  for (const line of lines) {
    assertMinorAmount(line.amount, 'share', line.member_id);
    if (!hasSignOf(line.amount, total)) {
      throw new SplitError(
        'SIGN_MISMATCH',
        `share ${line.amount} of ${line.member_id} does not have the sign of ${total}`,
        line.member_id,
      );
    }
  }
  if (!lines.some((l) => l.amount !== 0)) {
    throw new SplitError('NO_PARTICIPANTS', 'no participant has a non-zero share');
  }
  const sum = exactSum(lines.map((l) => l.amount));
  if (sum !== BigInt(total)) {
    throw new SplitError('SHARES_SUM_MISMATCH', `shares sum to ${sum}, not ${total}`);
  }
}

/**
 * Computes the shares of an expense in original minor units (sections 2.2, 2.3, 2.6, D10).
 * The shares sum exactly to `total`. A negative total (refund) mirrors the positive result.
 * Returns one line for each participant row, zero shares included, in member ID order (G5),
 * so the result does not depend on the input order. Throws SplitError on invalid input.
 * `registry` is for tests; callers use the default.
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
 * What the fold learns of an item split at one total, from one breakdown (M5 security review,
 * U1):
 * - `open`: an open receipt (I21), with the code of the broken receipt rule
 *   (`openReceiptError`), or null.
 * - `counted`: the lines that `computeShares(total, split, context)` gives.
 * - `invalid`: the SplitError that `computeShares(total, split, context)` throws, for a split that
 *   is not open.
 */
export type ItemShareOutcome =
  | {
      readonly kind: 'open';
      readonly issue: ItemAssignmentIssue;
      readonly receiptError: SplitErrorCode | null;
    }
  | { readonly kind: 'counted'; readonly lines: ShareLine[] }
  | { readonly kind: 'invalid'; readonly error: SplitError };

/**
 * `isOpenReceipt`, `openReceiptError`, and `computeShares` of one item split at one total, with
 * one breakdown in place of three (M5 review, U1). The result matches what those give one by one.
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
    if (!(error instanceof SplitError)) throw error;
    // Malformed: not open. `computeShares` checks the total before the split.
    try {
      assertExpenseTotal(total);
    } catch (totalError) {
      if (!(totalError instanceof SplitError)) throw totalError;
      return { kind: 'invalid', error: totalError };
    }
    return { kind: 'invalid', error };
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
    if (!(error instanceof SplitError)) throw error;
    return { kind: 'invalid', error };
  }
}
