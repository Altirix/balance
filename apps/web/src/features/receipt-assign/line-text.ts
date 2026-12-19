import { t } from '../../i18n';
import { formatAmount } from '../../components/money';
import type { ReceiptLineView } from './model';

/**
 * The small text under the price of a line: the tax that the taker pays in it ("incl. £2.00 tax
 * (A)"), or "no tax (Z)" for a line of a code with no tax. Null when the line has no exact tax
 * part to show (04 section 3.11).
 */
export function lineTaxText(line: ReceiptLineView, currency: string): string | null {
  const s = t.receipt.assign;
  if (line.tax > 0) return s.taxPart(formatAmount(line.tax, currency), line.taxCode);
  if (line.taxCode !== null && line.gross === line.price) return s.noTax(line.taxCode);
  return null;
}

/** "£8.99, coupon -£4.50": the list price and the coupon of a line, or null when no coupon. */
export function lineCouponText(line: ReceiptLineView, currency: string): string | null {
  if (line.coupon <= 0) return null;
  return t.receipt.assign.couponNote(
    formatAmount(line.price + line.coupon, currency),
    formatAmount(line.coupon, currency),
  );
}
