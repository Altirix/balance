import type { ReceiptTotalCheck } from '@balance/core';
import { formatAmount } from '../../features/expenses/format';
import type { ReviewLine } from '../../features/scan/review';
import { t } from '../../i18n';

/**
 * What decides if the quantity and coupon of a line show: a value other than the default (no
 * quantity or 1, no coupon), or a problem in them.
 */
export function lineDetailsNeeded(
  line: Pick<ReviewLine, 'kind' | 'quantity' | 'coupon'>,
  issue: { quantity?: true; coupon?: unknown } | undefined,
): boolean {
  if (line.kind !== 'item') return false;
  return (
    !['', '1'].includes(line.quantity.trim()) ||
    line.coupon.trim() !== '' ||
    issue?.quantity !== undefined ||
    issue?.coupon !== undefined
  );
}

/** The sticky bar under the lines: the sum of the receipt against the printed total. */
export interface TotalsBarView {
  state: 'bad' | 'ok' | 'idle';
  text: string;
}

export function totalsBarView(check: ReceiptTotalCheck | null, currency: string): TotalsBarView {
  const r = t.scan.review;
  if (check === null) return { state: 'bad', text: r.barIncomplete };
  const sum = formatAmount(check.computed, currency);
  if (check.kind === 'no_stated_total') return { state: 'idle', text: r.barNoTotal(sum) };
  const stated = formatAmount(check.stated, currency);
  if (check.kind === 'match') return { state: 'ok', text: r.barMatch(sum, stated) };
  const diff = formatAmount(Math.abs(check.difference), currency);
  return { state: 'bad', text: r.barMismatch(sum, stated, diff, check.difference > 0) };
}
