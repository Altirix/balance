/**
 * Error codes for split and payer validation.
 * Spec codes: section 2.3 (EXPENSE_ZERO, NO_PARTICIPANTS, UNKNOWN_MEMBER, PAYERS_SUM_MISMATCH,
 * SIGN_MISMATCH), section 1.3 (MONEY_NOT_INTEGER, MONEY_OUT_OF_RANGE) and section 3
 * (NO_ASSIGNED_ITEMS, RECEIPT_TOTAL_MISMATCH).
 * The spec gives no code for the other rules of sections 2.2 and 3, so these units name them.
 * RECEIPT_TOO_LARGE: an item split holds more assignee entries than
 * `MAX_RECEIPT_ASSIGNEE_ENTRIES` (M5 review, U1).
 */
export type SplitErrorCode =
  | 'EXPENSE_ZERO'
  | 'NO_PARTICIPANTS'
  | 'UNKNOWN_MEMBER'
  | 'PAYERS_SUM_MISMATCH'
  | 'SIGN_MISMATCH'
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'DUPLICATE_MEMBER'
  | 'NO_PAYERS'
  | 'SHARES_SUM_MISMATCH'
  | 'PERCENT_OUT_OF_RANGE'
  | 'PERCENT_SUM_MISMATCH'
  | 'WEIGHT_OUT_OF_RANGE'
  | 'WEIGHT_SUM_ZERO'
  | 'METHOD_NOT_IMPLEMENTED'
  | 'METHOD_UNKNOWN'
  | 'NO_ASSIGNED_ITEMS'
  | 'RECEIPT_TOTAL_MISMATCH'
  | 'ITEM_UNASSIGNED'
  | 'ITEM_WEIGHT_SUM_ZERO'
  | 'ITEM_AMOUNT_NEGATIVE'
  | 'ITEM_DISCOUNT_EXCEEDS_ITEMS'
  | 'ITEM_REFUND_UNSUPPORTED'
  | 'ITEM_SUBTOTAL_NEGATIVE'
  | 'RECEIPT_TOO_LARGE';

/** Error thrown by split and payer functions. Read `code` for a stable machine-readable reason. */
export class SplitError extends Error {
  readonly code: SplitErrorCode;
  /** The member the error is about, when there is one. */
  readonly memberId: string | null;

  constructor(code: SplitErrorCode, message: string, memberId: string | null = null) {
    super(`${code}: ${message}`);
    this.name = 'SplitError';
    this.code = code;
    this.memberId = memberId;
  }
}
