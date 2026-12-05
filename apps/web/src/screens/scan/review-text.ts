import type { ReceiptErrorCode } from '@balance/core';
import type { ScanWarning } from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import type { AmountError } from '../../features/expenses/money-input';
import type { FieldIssue, LineWarningCode } from '../../features/scan/review';
import { t } from '../../i18n';

/** Message of a money field problem. `price` is a line price (above 0), `field` is tax and the like. */
export function amountMessageFor(
  issue: FieldIssue,
  currency: string,
  kind: 'price' | 'field',
): string {
  const e = t.scan.review.errors;
  const error: AmountError = issue.error;
  switch (error) {
    case 'range':
      return kind === 'price' ? e.priceRange : e.amountRange;
    case 'precision':
      return kind === 'price'
        ? e.pricePrecision(issue.digits, currency)
        : e.amountPrecision(issue.digits, currency);
    case 'empty':
    case 'zero':
      return kind === 'price' ? e.priceEmpty : e.amountInvalid;
    default:
      return kind === 'price' ? e.priceInvalid : e.amountInvalid;
  }
}

/** Why core refuses the receipt as a whole, as a sentence. */
export function structureMessage(code: ReceiptErrorCode): string {
  const r = t.scan.review;
  switch (code) {
    case 'RECEIPT_NO_ITEMS':
      return r.needLines;
    case 'RECEIPT_TOO_MANY_ITEMS':
      return r.tooManyLines;
    default:
      return r.discountTooBig;
  }
}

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

/** The sentence for a warning of one line, including the on-device "check this line" mark. */
export function lineWarningText(code: LineWarningCode, currency: string): string {
  return code === 'item_check' ? t.scan.itemCheck : warningText({ code }, currency);
}
