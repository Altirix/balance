import type { Frequency } from '@balance/schema';
import { nextOccurrences, type RecurrenceRule } from '../../src/recurrence/index';

/** Builds a rule with no end. `patch` overrides any field. */
export function rule(
  frequency: Frequency,
  anchor: string,
  patch: Partial<RecurrenceRule> = {},
): RecurrenceRule {
  return { frequency, anchor_date: anchor, day_of_month: null, end_date: null, ...patch };
}

/** The first `n` runs of a rule (at most the catch-up cap). */
export function runs(r: RecurrenceRule, n: number): string[] {
  return nextOccurrences(r, null, n);
}
