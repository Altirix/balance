import { formatAmount as formatMoneyText } from '../../features/currency/format';
import { amountFieldText, formatAmount } from '../../features/settlements/money';
import { previewPayment } from '../../features/settlements/preview';
import type { BalanceView } from '../../features/settlements/view';

/*
 * What Settle up (`SettleUp`) and Pay (`Pay`) share: the amount that follows the suggested
 * transfer, the preview of the payment, and the steps of "Mark as paid".
 */

type Transfer = BalanceView['transfers'][number];

/** The amount field: what the member typed, else the suggested transfer in the group currency. */
export function followedText(
  typed: string | null,
  suggested: Transfer | undefined,
  currency: string,
  view: BalanceView,
): string {
  if (typed !== null) return typed;
  if (suggested === undefined || currency !== view.currency) return '';
  return amountFieldText(suggested.amount, view.currency);
}

export type PaymentPreview = NonNullable<ReturnType<typeof previewPayment>>;

/** The balances after the payment, or null while there is no amount in the group currency. */
export function previewOf(
  view: BalanceView,
  from: string,
  to: string,
  baseMinor: number | null,
): PaymentPreview | null {
  if (baseMinor === null || baseMinor <= 0) return null;
  return previewPayment(view.balances, { from, to, amount: baseMinor });
}

/** True when the payment pays more than the payer owes or the receiver is owed. */
export function overpays(preview: PaymentPreview | null): boolean {
  if (preview === null) return false;
  return preview.overpayment.fromOverpays || preview.overpayment.toOverpaid;
}

/**
 * What "Mark as paid" does next: focus the amount or the rate, ask about an overpayment once,
 * or save.
 */
export function markPaidStep(input: {
  amountOk: boolean;
  rateBlocked: boolean;
  baseMinor: number | null;
  over: boolean;
  confirming: boolean;
}): 'amount' | 'rate' | 'confirm' | 'save' {
  if (!input.amountOk) return 'amount';
  if (input.rateBlocked || input.baseMinor === null || input.baseMinor <= 0) return 'rate';
  return input.over && !input.confirming ? 'confirm' : 'save';
}

/** The paid amount; a foreign one with its value in the group currency. */
export function paidAmountText(
  minor: number,
  currency: string,
  baseMinor: number,
  view: BalanceView,
): string {
  if (currency === view.currency) return formatAmount(minor, view.currency);
  return `${formatMoneyText(minor, currency)} (${formatAmount(baseMinor, view.currency)})`;
}
