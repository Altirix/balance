import {
  applyTransfers,
  checkOverpayment,
  simplifyDebts,
  type Balances,
  type OverpaymentCheck,
  type Transfer,
} from '@balance/core';

export interface PaymentPreview {
  /** Balances of the two members after the payment. */
  fromAfter: number;
  toAfter: number;
  overpayment: OverpaymentCheck;
  /** What the payer owes now (0 or more), for the over-payment text. */
  fromOwes: number;
  /** What the receiver is owed now (0 or more). */
  toOwed: number;
  /** Transfers that remain after the payment. */
  remaining: Transfer[];
}

/**
 * "After this payment": apply one payment to the balances with core. Does not change the input.
 * Null while a member of the payment has no balance yet (a member who just joined, before the
 * balances catch up), where core would refuse the transfer.
 */
export function previewPayment(balances: Balances, payment: Transfer): PaymentPreview | null {
  if (!balances.has(payment.from) || !balances.has(payment.to)) return null;
  const after = applyTransfers(balances, [payment]);
  return {
    fromAfter: after.get(payment.from) ?? 0,
    toAfter: after.get(payment.to) ?? 0,
    overpayment: checkOverpayment(balances, payment),
    fromOwes: Math.max(0, -(balances.get(payment.from) ?? 0)),
    toOwed: Math.max(0, balances.get(payment.to) ?? 0),
    remaining: simplifyDebts(after),
  };
}
