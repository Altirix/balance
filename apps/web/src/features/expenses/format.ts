import { amountToInputText, formatAmount } from '../currency/format';

/**
 * Money text for screens. All formatting lives in `features/currency/format.ts`, which knows the
 * minor units of each currency and falls back to the plain code when the list has no symbol.
 */
export { amountToInputText, formatAmount };

/** Show a deduction such as a receipt discount: "-£5.00". */
export function formatDeduction(amount: number, currency: string): string {
  return `-${formatAmount(amount, currency)}`;
}
