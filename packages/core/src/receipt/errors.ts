/**
 * Error codes of the receipt helpers (M5-04, M5-05). Split rule failures keep their SplitError
 * codes; these are the steps around them.
 * - `RECEIPT_CURRENCY_UNKNOWN`: the scan currency is not in the core currency table.
 * - `RECEIPT_AMOUNT_INVALID`: an amount is not an integer in the money range, or has the wrong sign.
 * - `RECEIPT_TOO_MANY_ITEMS`: more lines than `MAX_RECEIPT_ITEMS`.
 * - `RECEIPT_NO_ITEMS`: no lines.
 * - `RECEIPT_TOTAL_MISMATCH`: the lines do not sum to the stated total. Resolve it first.
 * - `RECEIPT_PAYERS_INVALID`: the payer lines do not sum to the receipt total.
 * - `RECEIPT_RATE_MISSING`: a foreign currency receipt needs a rate.
 * - `RECEIPT_INVALID`: the built expense breaks a schema rule or an invariant.
 * - `RECEIPT_NOT_ITEM_SPLIT`: the expense does not use the item split.
 * - `RECEIPT_ITEM_UNKNOWN`: no line has this item ID.
 */
export type ReceiptErrorCode =
  | 'RECEIPT_CURRENCY_UNKNOWN'
  | 'RECEIPT_AMOUNT_INVALID'
  | 'RECEIPT_TOO_MANY_ITEMS'
  | 'RECEIPT_NO_ITEMS'
  | 'RECEIPT_TOTAL_MISMATCH'
  | 'RECEIPT_PAYERS_INVALID'
  | 'RECEIPT_RATE_MISSING'
  | 'RECEIPT_INVALID'
  | 'RECEIPT_NOT_ITEM_SPLIT'
  | 'RECEIPT_ITEM_UNKNOWN';

/** Error thrown by the receipt helpers. Read `code` for a stable machine-readable reason. */
export class ReceiptError extends Error {
  readonly code: ReceiptErrorCode;

  constructor(code: ReceiptErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ReceiptError';
    this.code = code;
  }
}
