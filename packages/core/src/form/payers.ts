import { MemberId } from '@balance/schema';
import { money, negate, sum } from '../money/index';
import { splitAmongPayers, validatePayerLines } from '../split/compute';
import { SplitError, type SplitErrorCode } from '../split/errors';
import type { PayerLine } from '../split/types';
import { parseAmountText } from './amount';

/**
 * The "Paid by" field. Two or more payers share the total equally; a payer whose amount was
 * typed is pinned to it and the others share what is left (`splitAmongPayers`). Clearing a typed
 * amount unpins it.
 */
export interface PayersDraft {
  /** False: one payer, the form's `payerId`. True: the list below. */
  several: boolean;
  /** The payers, in member order. */
  included: string[];
  /** Typed text of each pinned payer; no or empty text is not pinned. */
  amounts: Record<string, string>;
}

export function newPayersDraft(): PayersDraft {
  return { several: false, included: [], amounts: {} };
}

export interface PayersContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
}

/** How a sum stands against its target; `pending` while there is nothing to compare yet. */
export interface GapBalance {
  kind: 'balanced' | 'short' | 'over' | 'pending';
  /** 0 or more. */
  gap: number;
}

/** How `sum` stands against `target`. */
export function gapBalance(target: number, sum: number) {
  const gap = target - sum;
  if (gap === 0) return { kind: 'balanced' as const, gap: 0 };
  return { kind: gap > 0 ? ('short' as const) : ('over' as const), gap: Math.abs(gap) };
}

/** The sum of minor amounts, or null when one of them is not valid money. */
export function sumMinor(values: readonly number[], currency: string): number | null {
  try {
    return sum(
      values.map((v) => money(v, currency)),
      currency,
    ).amount;
  } catch {
    return null;
  }
}

/** The code of a split error; any other error is thrown again. */
export function splitErrorCode(error: unknown): SplitErrorCode {
  if (error instanceof SplitError) return error.code;
  throw error;
}

export interface PayersEvaluation {
  /** Signed payer lines, in member ID order. Null until they are valid. */
  lines: PayerLine[] | null;
  /** Positive minor units for each member who pays, for display. */
  amounts: Record<string, number>;
  fieldErrors: Record<string, true>;
  error: SplitErrorCode | null;
  /** Paid so far, positive. Null while a field is not valid. */
  paid: number | null;
  balance: GapBalance;
  valid: boolean;
}

const PENDING: GapBalance = { kind: 'pending', gap: 0 };

export function pinnedOf(draft: PayersDraft): string[] {
  return draft.included.filter((id) => (draft.amounts[id] ?? '').trim() !== '');
}

/**
 * Checks the payers. With no pinned payer the lines are `splitAmongPayers` of the total.
 * Otherwise the pinned amounts stay, the others share what is left (nothing when nothing is
 * left), and `validatePayerLines` checks the lines as exact amounts are checked.
 */
export function evaluatePayers(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  const entered: Record<string, number> = {};
  const fieldErrors: Record<string, true> = {};
  for (const id of pinnedOf(draft)) {
    const parsed = parseAmountText(draft.amounts[id] ?? '', ctx.currency, { allowZero: true });
    if (parsed.ok) entered[id] = parsed.amount;
    else fieldErrors[id] = true;
  }
  const none = { lines: null, amounts: entered, fieldErrors, error: null, paid: null };
  const fail = (error: SplitErrorCode | null = null) => ({
    ...none,
    error,
    balance: PENDING,
    valid: false,
  });
  if (Object.keys(fieldErrors).length > 0) return fail();
  const pinnedPaid = sumMinor(Object.values(entered), ctx.currency);
  if (ctx.total === null || pinnedPaid === null) return { ...fail(), paid: pinnedPaid };
  const total = ctx.total;
  const signed = (v: number) => (total < 0 && v !== 0 ? negate(money(v, ctx.currency)).amount : v);
  const free = draft.included.filter((id) => !(id in entered)).map((id) => MemberId.parse(id));
  const context = { memberIds: ctx.groupMemberIds };
  const rest = Math.abs(total) - pinnedPaid;
  try {
    if (free.length === draft.included.length) {
      const lines = splitAmongPayers(total, free, context);
      const amounts = Object.fromEntries(lines.map((l) => [l.member_id, Math.abs(l.amount)]));
      const paid = Math.abs(total);
      return { ...none, amounts, lines, paid, balance: gapBalance(paid, paid), valid: true };
    }
    const amounts: Record<string, number> = { ...entered };
    for (const id of free) amounts[id] = 0;
    if (free.length > 0 && rest > 0) {
      for (const part of splitAmongPayers(signed(rest), free, context)) {
        amounts[part.member_id] = Math.abs(part.amount);
      }
    }
    const paid = sumMinor(Object.values(amounts), ctx.currency);
    const balance = paid === null ? PENDING : gapBalance(Math.abs(total), paid);
    const base = { ...none, amounts, paid, balance };
    try {
      const lines = validatePayerLines(
        total,
        Object.entries(amounts)
          .filter(([, amount]) => amount > 0)
          .map(([id, amount]) => ({ member_id: MemberId.parse(id), amount: signed(amount) })),
        context,
      );
      return { ...base, lines, valid: true };
    } catch (e) {
      return { ...base, error: splitErrorCode(e), valid: false };
    }
  } catch (e) {
    return fail(splitErrorCode(e));
  }
}
