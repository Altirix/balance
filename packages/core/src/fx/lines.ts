import { allocate } from '../money/allocate';
import { assertAmount } from '../money/money';
import { convertMinor } from './convert';
import { FxError } from './errors';
import { parseRate, type DecimalRate } from './rate';

/** A payer or share line in the original currency. */
export interface OriginalLine {
  readonly member_id: string;
  readonly amount: number;
}

/** A payer or share line with its base amount, as stored on the expense. */
export interface ConvertedLine {
  readonly member_id: string;
  readonly amount: number;
  readonly base_amount: number;
}

/**
 * Splits `baseAmount` over `lines` in proportion to their original amounts with `allocate`
 * (section 4.3, D10): parts sum to `baseAmount` exactly, ties go to the lower member ID.
 * Original amounts are weights by absolute value; a negative total (refund, D31) gives the
 * mirror of the positive result. Requirements: lines sum to `amount` (not 0) and none has the
 * opposite sign; otherwise `LINES_INVALID`.
 */
export function allocateBaseLines(
  amount: number,
  baseAmount: number,
  lines: readonly OriginalLine[],
): ConvertedLine[] {
  assertAmount(amount);
  assertAmount(baseAmount);
  if (amount === 0) throw new FxError('LINES_INVALID', 'amount is 0');
  if (lines.length === 0) throw new FxError('LINES_INVALID', 'there are no lines');
  let sum = 0n;
  for (const line of lines) {
    assertAmount(line.amount);
    if (line.amount !== 0 && line.amount > 0 !== amount > 0) {
      throw new FxError('LINES_INVALID', `line of ${line.member_id} has the wrong sign`);
    }
    sum += BigInt(line.amount);
  }
  if (sum !== BigInt(amount)) {
    throw new FxError('LINES_INVALID', `lines sum to ${sum}, not ${amount}`);
  }
  const parts = allocate(
    baseAmount,
    lines.map((l) => l.member_id),
    lines.map((l) => Math.abs(l.amount)),
  );
  return lines.map((line, i) => ({
    member_id: line.member_id,
    amount: line.amount,
    base_amount: parts[i] as number,
  }));
}

/** Inputs of `convertExpenseLines`. */
export interface ConvertExpenseInput {
  /** Expense total in minor units of `currency`. Negative for a refund. */
  readonly amount: number;
  readonly currency: string;
  /** Group base currency. */
  readonly baseCurrency: string;
  /** Base units for 1 original unit. Must be "1" (by value) when the currencies are the same. */
  readonly rate: string | DecimalRate;
  readonly payers: readonly OriginalLine[];
  readonly shares: readonly OriginalLine[];
}

/** Base values of an expense: the total and every payer and share line. */
export interface ConvertedExpense {
  readonly base_amount: number;
  readonly payers: ConvertedLine[];
  readonly shares: ConvertedLine[];
}

/**
 * Converts an expense to the base currency (section 4.3): the total once with `convertMinor`,
 * then payer lines and share lines each with `allocateBaseLines` in proportion to the original
 * lines. Never converts a line on its own, so each list sums to `base_amount` exactly. Item
 * splits need nothing more: their shares are ordinary share lines. Throws `RATE_INVALID` for a
 * rate other than 1 between equal currencies.
 */
export function convertExpenseLines(input: ConvertExpenseInput): ConvertedExpense {
  const rate = typeof input.rate === 'string' ? parseRate(input.rate) : input.rate;
  if (input.currency === input.baseCurrency && rate.mantissa !== 10n ** BigInt(rate.scale)) {
    throw new FxError('RATE_INVALID', 'the rate between equal currencies must be 1');
  }
  const base = convertMinor(input.amount, rate, input.currency, input.baseCurrency);
  return {
    base_amount: base,
    payers: allocateBaseLines(input.amount, base, input.payers),
    shares: allocateBaseLines(input.amount, base, input.shares),
  };
}
