/**
 * Error codes for split and payer validation.
 * Spec codes: section 2.3 (EXPENSE_ZERO, NO_PARTICIPANTS, UNKNOWN_MEMBER, PAYERS_SUM_MISMATCH,
 * SIGN_MISMATCH) and section 1.3 (MONEY_NOT_INTEGER, MONEY_OUT_OF_RANGE).
 * The spec gives no code for the other rules of section 2.2, so this unit names them.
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
  | 'METHOD_UNKNOWN';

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
