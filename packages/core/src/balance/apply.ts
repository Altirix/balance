import { BalanceError } from './errors';
import type { Balances, Transfer } from './types';
import { sortedValidEntries, toBalances } from './validate';

function checkTransfer(t: Transfer, balances: Balances): void {
  if (!Number.isSafeInteger(t.amount) || t.amount <= 0) {
    throw new BalanceError('TRANSFER_INVALID', `amount ${String(t.amount)} is not an integer > 0`);
  }
  if (t.from === t.to) {
    throw new BalanceError('TRANSFER_INVALID', `${t.from} pays itself`);
  }
  for (const id of [t.from, t.to]) {
    if (!balances.has(id)) throw new BalanceError('TRANSFER_INVALID', `unknown member ${id}`);
  }
}

/**
 * Returns the balances after the payments (section 5.2): `from` goes up, `to` goes down.
 * Use it to preview "after this payment" or to check transfers. The input is not changed.
 * Balances must be zero-sum safe integers; each payment needs known, distinct members and an
 * integer amount > 0. Over-payments are allowed and flip signs.
 */
export function applyTransfers(balances: Balances, transfers: readonly Transfer[]): Balances {
  const entries = sortedValidEntries(balances);
  const totals = new Map<string, bigint>(entries.map(([id, v]) => [id, BigInt(v)]));
  for (const t of transfers) {
    checkTransfer(t, balances);
    totals.set(t.from, (totals.get(t.from) ?? 0n) + BigInt(t.amount));
    totals.set(t.to, (totals.get(t.to) ?? 0n) - BigInt(t.amount));
  }
  return toBalances(totals);
}

/** Over-payment flags for one planned payment (section 5.2). */
export interface OverpaymentCheck {
  /** True when the amount is more than `from` owes: `x > -balance(from)`. */
  readonly fromOverpays: boolean;
  /** True when the amount is more than `to` is owed: `x > balance(to)`. */
  readonly toOverpaid: boolean;
}

/**
 * Tells the UI whether a payment is an over-payment (section 5.2). It is still allowed.
 * A member missing from `balances` counts as 0.
 */
export function checkOverpayment(balances: Balances, payment: Transfer): OverpaymentCheck {
  if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
    throw new BalanceError('TRANSFER_INVALID', `amount ${String(payment.amount)} is not > 0`);
  }
  const x = BigInt(payment.amount);
  const from = BigInt(balances.get(payment.from) ?? 0);
  const to = BigInt(balances.get(payment.to) ?? 0);
  return { fromOverpays: x > -from, toOverpaid: x > to };
}
