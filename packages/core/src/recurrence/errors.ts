/**
 * Error codes for recurrence functions (04 Algorithms section 8).
 * The spec gives no codes for section 8, so this unit names them.
 * `NO_ACTIVE_MEMBERS` matches the section 6.2 fallback case without any active member.
 */
export type RecurrenceErrorCode =
  | 'DATE_INVALID'
  | 'RULE_INVALID'
  | 'TIME_ZONE_UNKNOWN'
  | 'LIMIT_INVALID'
  | 'NOT_AN_OCCURRENCE'
  | 'PRESET_MISSING'
  | 'ROSTER_INVALID'
  | 'NO_ACTIVE_MEMBERS'
  | 'SPLIT_UNSUPPORTED'
  | 'CURRENCY_CONVERSION_UNSUPPORTED'
  | 'EXPENSE_INVALID';

/** Error thrown by recurrence functions. Read `code` for a stable machine-readable reason. */
export class RecurrenceError extends Error {
  readonly code: RecurrenceErrorCode;

  constructor(code: RecurrenceErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'RecurrenceError';
    this.code = code;
  }
}
