/**
 * Error codes for money operations.
 * The first four come from claude/04-algorithms.md section 1.3 and 1.4.
 */
export type MoneyErrorCode =
  | 'MONEY_NOT_INTEGER'
  | 'MONEY_OUT_OF_RANGE'
  | 'CURRENCY_UNKNOWN'
  | 'CURRENCY_MISMATCH'
  | 'ALLOCATE_INVALID';

/** Base of the core errors: the message starts with the stable machine-readable `code`. */
export class CodedError<C extends string> extends Error {
  constructor(
    readonly code: C,
    message: string,
  ) {
    super(`${code}: ${message}`);
  }
}

/** Error thrown by money functions. Read `code` for a stable machine-readable reason. */
export class MoneyError extends CodedError<MoneyErrorCode> {
  override name = 'MoneyError';
}
