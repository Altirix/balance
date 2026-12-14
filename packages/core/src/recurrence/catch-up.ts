import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { localDate, parseCalendarDate } from './calendar';
import {
  assertLimit,
  boundedRun,
  compileRule,
  firstIndexAfter,
  firstIndexOnOrAfter,
  type RecurrenceRule,
} from './schedule';

/** Pause state of a bill, as the projection keeps it (`RecurringRecord`). */
export interface RecurrenceStatus {
  readonly paused: boolean;
  /** `resume_from` of the last `recurring.resumed`, or null. No run before it posts. */
  readonly resumeFrom: string | null;
}

/** Inputs of `dueOccurrencesOn`: the local date of today is already known. */
export interface DueOccurrencesInput {
  readonly rule: RecurrenceRule;
  /** Pause state. Absent means active and never resumed. */
  readonly status?: RecurrenceStatus;
  /** Date of the last posted run, or null when none has posted. Only later runs are due. */
  readonly lastPosted: string | null;
  /** Stored `next_due` of the bill, or null. Runs before it are skipped. */
  readonly nextDue?: string | null;
  /** Most runs to return. Default and maximum `MAX_RECURRING_CATCH_UP`. */
  readonly limit?: number;
  /** Local date of today in the group time zone. A run on this date is due. */
  readonly today: string;
}

/** Inputs of `dueOccurrences`: the clock and the group time zone. */
export interface CatchUpInput extends Omit<DueOccurrencesInput, 'today'> {
  /** The current instant (UTC). The caller reads the clock. */
  readonly now: Date | number;
  /** IANA time zone of the group (D28). */
  readonly timeZone: string;
}

/** Result of a catch-up. */
export interface CatchUpResult {
  /** Local date of `now` in the group time zone. */
  readonly today: string;
  /** Due run dates in date order, at most `limit`. Each is an expense date (section 8.1). */
  readonly due: readonly string[];
  /** True when more runs are due than `limit` allowed. They post on the next tick. */
  readonly truncated: boolean;
  /**
   * First run after the returned ones, due or not: the new `next_due` of the bill.
   * Null when the schedule has ended or the bill is paused.
   */
  readonly nextDue: string | null;
}

function maxIndex(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  return Math.max(a, b);
}

/**
 * Lists the runs that are due on `today` and not posted yet (section 8.2, catch-up).
 * A run is due when `today >= run date`, it is after `lastPosted`, on or after `nextDue` and
 * `status.resumeFrom`, and within the end conditions. A paused bill has no due runs, and runs
 * before `resumeFrom` never post (02 Architecture section 6.2: no catch-up for the paused
 * interval). Long gaps cost no extra work: the first index is computed, not searched.
 */
export function dueOccurrencesOn(input: DueOccurrencesInput): CatchUpResult {
  const limit = input.limit ?? MAX_RECURRING_CATCH_UP;
  assertLimit(limit);
  const c = compileRule(input.rule);
  const { today } = input;
  parseCalendarDate(today, 'today');
  const status = input.status ?? { paused: false, resumeFrom: null };
  if (status.paused) return { today, due: [], truncated: false, nextDue: null };
  let start: number | null = input.lastPosted === null ? 0 : firstIndexAfter(c, input.lastPosted);
  const nextDue = input.nextDue ?? null;
  if (nextDue !== null) start = maxIndex(start, firstIndexOnOrAfter(c, nextDue));
  if (status.resumeFrom !== null) {
    start = maxIndex(start, firstIndexOnOrAfter(c, status.resumeFrom));
  }
  const due: string[] = [];
  if (start === null) return { today, due, truncated: false, nextDue: null };
  for (let index = start; ; index += 1) {
    const date = boundedRun(c, index);
    if (date === null) return { today, due, truncated: false, nextDue: null };
    if (date > today) return { today, due, truncated: false, nextDue: date };
    if (due.length === limit) return { today, due, truncated: true, nextDue: date };
    due.push(date);
  }
}

/**
 * Lists the due runs for the current instant: `today` is the local date of `now` in the group
 * time zone (section 8.1). See `dueOccurrencesOn` for the rules. Pure: `now` is an argument.
 */
export function dueOccurrences(input: CatchUpInput): CatchUpResult {
  return dueOccurrencesOn({ ...input, today: localDate(input.timeZone, input.now) });
}
