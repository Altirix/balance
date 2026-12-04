/**
 * Error codes for currency conversion and rate lock (04 Algorithms section 4).
 * The spec gives no codes for section 4, so this unit names them.
 * Unknown currency codes throw `MoneyError` `CURRENCY_UNKNOWN` from the money module.
 */
export type FxErrorCode =
  | 'RATE_INVALID'
  | 'RATE_OUT_OF_RANGE'
  | 'CONVERSION_OUT_OF_RANGE'
  | 'LINES_INVALID'
  | 'RATE_TABLE_INVALID'
  | 'RATE_DATE_INVALID';

/** Error thrown by fx functions. Read `code` for a stable machine-readable reason. */
export class FxError extends Error {
  readonly code: FxErrorCode;

  constructor(code: FxErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'FxError';
    this.code = code;
  }
}
