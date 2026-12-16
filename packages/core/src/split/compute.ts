import type { Split, SplitMethod } from '@balance/schema';
import { SplitError } from './errors';
import { SPLIT_HANDLERS } from './registry';
import type { ShareLine, SplitContext, SplitHandler, SplitHandlerRegistry } from './types';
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
  const method: unknown = (split as { method?: unknown }).method;
  if (!isSplitMethod(method, registry)) {
    throw new SplitError('METHOD_UNKNOWN', `unknown split method ${String(method)}`);
  }
  const resolved = resolveContext(context);
  const handler = registry[method] as SplitHandler<SplitMethod>;
  const lines = handler(total, split.inputs as never, resolved);
  assertShareLines(total, lines, resolved);
  return canonicalLines(lines);
}
