import { addTo } from '../lookup';
import type { ExpenseRecord } from '../projection/state';

/**
 * Sums of the live refunds of one original: what the caps of I29 read. The fold draft keeps one
 * per original and changes it by the delta of each stored refund, so the check of one refund
 * costs the members of its lines, not every earlier refund of the original (Fable review S2).
 */
export interface RefundTally {
  /** Live refunds. */
  count: number;
  /** Live refunds by currency. */
  readonly currencies: Map<string, number>;
  /** What the live refunds give back, in positive minor units. */
  total: number;
  /** What the live refunds give back of each member's share, in positive minor units. */
  readonly back: Map<string, number>;
}

/** Adds a live refund to the tally (`sign` 1), or takes it out (`sign` -1). */
export function countRefund(tally: RefundTally, refund: ExpenseRecord, sign: 1 | -1): void {
  tally.count += sign;
  addTo(tally.currencies, refund.data.currency, sign);
  tally.total -= sign * refund.data.amount;
  for (const line of refund.data.shares) addTo(tally.back, line.member_id, -sign * line.amount);
}

/** The tally of `refunds`, which must be live. */
export function tallyRefunds(refunds: readonly ExpenseRecord[]): RefundTally {
  const tally: RefundTally = { count: 0, currencies: new Map(), total: 0, back: new Map() };
  for (const refund of refunds) countRefund(tally, refund, 1);
  return tally;
}

export function copyTally(tally: RefundTally): RefundTally {
  return { ...tally, currencies: new Map(tally.currencies), back: new Map(tally.back) };
}
