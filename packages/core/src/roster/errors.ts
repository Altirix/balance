/**
 * Error codes for roster functions (04 Algorithms section 6, D14, D15).
 * The spec gives no codes for the roster, so this unit names them. `LEAVE_BEFORE_JOIN` and
 * `PERIODS_OVERLAP` are the two halves of I10.
 */
export type RosterErrorCode =
  | 'DATE_INVALID'
  | 'UNKNOWN_MEMBER'
  | 'NO_PERIODS'
  | 'TOO_MANY_PERIODS'
  | 'LEAVE_BEFORE_JOIN'
  | 'PERIODS_OVERLAP'
  | 'NO_OPEN_PERIOD'
  | 'NO_CLOSED_PERIOD'
  | 'ALREADY_ACTIVE';

/** Error thrown by roster functions. Read `code` for a stable machine-readable reason. */
export class RosterError extends Error {
  readonly code: RosterErrorCode;
  /** The member the error is about, when there is one. */
  readonly memberId: string | null;

  constructor(code: RosterErrorCode, message: string, memberId: string | null = null) {
    super(`${code}: ${message}`);
    this.name = 'RosterError';
    this.code = code;
    this.memberId = memberId;
  }
}
