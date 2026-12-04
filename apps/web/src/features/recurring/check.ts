import { RecurrenceError, nextOccurrences, type RecurrenceErrorCode } from '@balance/core';
import type { RecurringCreatedPayload } from '@balance/schema';

/**
 * The reason core gives against a bill, or null. Runs the schedule rule, so a bad date or day
 * shows up, and checks what the worker cannot post: an item split, a foreign currency, or an
 * exact split together with pro-rata (04 Algorithms section 8.4).
 */
export function billRuleProblem(
  bill: RecurringCreatedPayload,
  baseCurrency: string,
): RecurrenceErrorCode | null {
  try {
    nextOccurrences(bill, null, 1);
  } catch (error) {
    if (error instanceof RecurrenceError) return error.code;
    throw error;
  }
  if (bill.currency !== baseCurrency) return 'CURRENCY_CONVERSION_UNSUPPORTED';
  if (bill.split?.method === 'item') return 'SPLIT_UNSUPPORTED';
  if (bill.split?.method === 'exact' && bill.pro_rata) return 'SPLIT_UNSUPPORTED';
  return null;
}

/** A bill that core refuses. `code` names the reason. */
export class RecurringInvalidError extends Error {
  readonly code: RecurrenceErrorCode;
  constructor(code: RecurrenceErrorCode) {
    super(code);
    this.code = code;
  }
}
