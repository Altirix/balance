import { CodedError } from '../money/errors';
/**
 * Error codes for balance and simplification functions.
 * `BALANCE_INVARIANT` comes from docs/04-algorithms.md section 5.1.
 */
export type BalanceErrorCode =
  | 'BALANCE_INVARIANT'
  | 'BALANCE_OUT_OF_RANGE'
  | 'BALANCE_NOT_INTEGER'
  | 'BALANCE_SUM_NOT_ZERO'
  | 'TRANSFER_INVALID'
  | 'SIMPLIFY_LIMIT_EXCEEDED'
  | 'SIMPLIFY_OPTION_INVALID';

/** Error thrown by balance and simplification functions. Read `code` for a stable reason. */
export class BalanceError extends CodedError<BalanceErrorCode> {
  override name = 'BalanceError';
}
