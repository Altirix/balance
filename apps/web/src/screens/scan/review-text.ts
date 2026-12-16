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

/** Message of a tax row field problem. */
export function groupIssueText(
  field: 'code' | 'rate' | 'tax',
  issue: FieldIssue | undefined,
  currency: string,
): string {
  const r = t.scan.review;
  if (field === 'code') return r.taxGroupCodeInvalid;
  if (field === 'rate') return r.taxGroupRateInvalid;
  if (issue !== undefined && issue.error === 'empty') return r.taxGroupTaxInvalid;
  return issue === undefined ? r.taxGroupTaxInvalid : amountMessageFor(issue, currency, 'field');
}

/**
 * The sentences of a tax or count check of the review: the fixed sentence of the code, then the
 * numbers that are off. `facts` has what the lines hold and the printed item count.
 */
export function checkTexts(
  warning: ScanWarning,
  currency: string,
  facts: { items: number; printedItems: number | null; savings: number },
): string[] {
  const r = t.scan.review;
  const out = [warningText(warning, currency)];
  const diff = warning.difference_minor;
  switch (warning.code) {
    case 'tax_groups_mismatch':
      if (diff !== undefined && diff !== 0) {
        out.push(
          diff > 0
            ? r.checkTaxDiffMore(formatAmount(diff, currency))
            : r.checkTaxDiffLess(formatAmount(-diff, currency)),
        );
      }
      break;
    case 'tax_rate_mismatch':
    case 'tax_group_net_mismatch':
    case 'tax_group_empty':
      if (warning.tax_code !== undefined) out.push(r.checkOfCode(warning.tax_code));
      break;
    case 'item_count_mismatch':
      if (facts.printedItems !== null) out.push(r.checkCount(facts.items, facts.printedItems));
      break;
    case 'savings_mismatch':
      if (diff !== undefined) {
        out.push(
          r.checkSavings(
            formatAmount(facts.savings, currency),
            formatAmount(facts.savings + diff, currency),
          ),
        );
      }
      break;
    default:
      break;
  }
  return out;
}
