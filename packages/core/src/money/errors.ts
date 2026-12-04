/**
 * Error codes for money operations.
 * The first five come from docs/04-algorithms.md section 1.3 and 1.4.
 */
export type MoneyErrorCode =
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'CURRENCY_UNKNOWN'
  | 'CURRENCY_MISMATCH'
  | 'MONEY_TOO_PRECISE'
  | 'MONEY_PARSE_INVALID'
  | 'ALLOCATE_INVALID';

/** Error thrown by money functions. Read `code` for a stable machine-readable reason. */
export class MoneyError extends Error {
  readonly code: MoneyErrorCode;

  constructor(code: MoneyErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'MoneyError';
    this.code = code;
  }
}
