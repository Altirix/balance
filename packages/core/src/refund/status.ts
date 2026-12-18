import type { ExpenseRecord, ProjectionState } from '../projection/state';
import { liveRefunds } from './rules';
import { ownEntry } from '../projection/records';

/** Refund state of an expense that can have linked refunds (I29, D39). */
export interface RefundStatus {
  /** Amount of the original, minor units of its currency, above 0. */
  readonly amount: number;
  /** What the live refunds give back, 0 or more. */
  readonly refunded: number;
  /** What can still be refunded: `amount - refunded`, 0 or more. */
  readonly remaining: number;
  /** `none`: no live refund. `partial`: some. `full`: nothing left to refund. */
  readonly kind: 'none' | 'partial' | 'full';
  /** Live refunds, by refund date, then in log order. */
  readonly refunds: readonly ExpenseRecord[];
}

/**
 * The refund state of `expenseId`, or null when it cannot have linked refunds: no such expense,
 * a refund (linked or entered on its own as a negative amount), or deleted.
 */
export function refundStatus(state: ProjectionState, expenseId: string): RefundStatus | null {
  const record = ownEntry(state.expenses, expenseId);
  if (record === undefined || record.deleted) return null;
  if (record.data.refund_of !== undefined || record.data.amount <= 0) return null;
  const refunds = liveRefunds(state, expenseId)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.data.expense_date.localeCompare(b.r.data.expense_date) || a.i - b.i)
    .map(({ r }) => r);
  const refunded = refunds.reduce((acc, r) => acc - r.data.amount, 0);
  const remaining = Math.max(0, record.data.amount - refunded);
  const kind = refunded === 0 ? 'none' : remaining === 0 ? 'full' : 'partial';
  return { amount: record.data.amount, refunded, remaining, kind, refunds };
}

/** The expense a linked refund gives money back for, deleted or not; undefined for any other. */
export function refundOriginal(
  state: ProjectionState,
  record: ExpenseRecord,
): ExpenseRecord | undefined {
  const link = record.data.refund_of;
  return link === undefined ? undefined : ownEntry(state.expenses, link);
}
