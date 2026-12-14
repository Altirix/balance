import { decimalsOf, type AmountResult } from '../../features/settlements/money';
import { t } from '../../i18n';

/** Message beside the amount field for a failed parse, or null when the amount is fine. */
export function amountError(result: AmountResult, currency: string): string | null {
  if (result.ok) return null;
  const s = t.balances.settle;
  switch (result.reason) {
    case 'precision':
      return s.amountErrorPrecision(decimalsOf(currency));
    case 'too-large':
      return s.amountErrorTooLarge;
    case 'empty':
      return t.common.amountErrorEmpty;
    default:
      return t.common.amountErrorEmpty;
  }
}
