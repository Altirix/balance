import type { ScanWarning } from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import { t } from '../../i18n';

/** The fixed sentence for a scan warning. The text of the receipt never goes into it. */
export function warningText(
  warning: Pick<ScanWarning, 'code'> & Partial<ScanWarning>,
  currency: string,
): string {
  const w = t.scan.warnings;
  switch (warning.code) {
    case 'total_mismatch':
      return w.total_mismatch(
        warning.difference_minor === undefined
          ? null
          : formatAmount(Math.abs(warning.difference_minor), currency),
      );
    case 'amount_invalid':
      return w.amount_invalid(
        warning.field === undefined ? null : (t.scan.warningFields[warning.field] ?? null),
      );
    default:
      return w[warning.code];
  }
}
