import {
  MS_PER_DAY,
  RecurrenceError,
  addDays,
  dayNumber,
  daysInMonth,
  formatCalendarDate,
  fromDayNumber,
  localDate,
  parseCalendarDate,
  type CalendarDate,
} from './calendar';
import { derivedUuid } from './sha256';
import {
  EventId,
  ExpenseId,
  type Frequency,
  MAX_RECURRING_CATCH_UP,
  MAX_YEAR,
} from '@balance/schema';

const FREQUENCIES: readonly Frequency[] = ['daily', 'weekly', 'monthly', 'yearly'];

/** Days between runs of a bill that repeats by days, or null for one that repeats by calendar. */
function daysPerRun(frequency: Frequency): number | null {
  if (frequency === 'daily') return 1;
  return frequency === 'weekly' ? 7 : null;
}

/**
 * The schedule part of a recurring bill (04 Algorithms section 8.1). The field names match
 * `RecurringStatePayload`, so a bill payload can be passed as it is.
 * `interval` and `count` are not in the schema or the docs yet; they default to 1 and no limit.
 */
export interface RecurrenceRule {
  readonly frequency: Frequency;
  /** Start date of the bill. Every run derives from it, never from the previous run (D18). */
  readonly anchor_date: string;
  /**
   * Monthly and yearly: the day the bill aims for, clamped to the month end. Null means the
   * anchor day. When it is before the anchor day, the first run is in the next month (or year),
   * so no run is before the anchor. Daily and weekly bills ignore it.
   */
  readonly day_of_month: number | null;
  /** Last date a run may have, inclusive. Null for no end. */
  readonly end_date: string | null;
  /** Runs every `interval` days, weeks, months or years. Default 1. */
  readonly interval?: number;
  /** Largest number of runs, counted from the anchor. Null or absent for no limit. */
  readonly count?: number | null;
}

/** A rule after validation, with the numbers that `rawRun` needs. Internal to this module. */
interface CompiledRule {
  readonly frequency: Frequency;
  readonly anchor: CalendarDate;
  readonly anchorDayNumber: number;
  /** Day of the month that monthly and yearly runs aim for. */
  readonly targetDay: number;
  /** Month index (`year * 12 + month - 1`) or year of run 0. Unused for daily and weekly. */
  readonly base: number;
  readonly interval: number;
  readonly count: number | null;
  readonly endDate: string | null;
}

const MAX_DAY_NUMBER = dayNumber({ year: MAX_YEAR, month: 12, day: 31 });

function ruleError(message: string): RecurrenceError {
  return new RecurrenceError('RULE_INVALID', message);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** Validates a rule. Throws `RULE_INVALID` or `DATE_INVALID`. */
function compileRule(rule: RecurrenceRule): CompiledRule {
  if (!FREQUENCIES.includes(rule.frequency)) {
    throw ruleError(`unknown frequency ${String(rule.frequency)}`);
  }
  const anchor = parseCalendarDate(rule.anchor_date, 'anchor_date');
  const dom = rule.day_of_month;
  if (dom !== null && (!Number.isSafeInteger(dom) || dom < 1 || dom > 31)) {
    throw ruleError(`day_of_month ${String(dom)} is not 1 to 31`);
  }
  const interval = rule.interval ?? 1;
  if (!isPositiveInteger(interval))
    throw ruleError(`interval ${String(interval)} is not 1 or more`);
  const count = rule.count ?? null;
  if (count !== null && !isPositiveInteger(count)) {
    throw ruleError(`count ${String(count)} is not 1 or more`);
  }
  const endDate = rule.end_date;
  if (endDate !== null) {
    parseCalendarDate(endDate, 'end_date');
    if (endDate < rule.anchor_date) throw ruleError('end_date is before anchor_date');
  }
  const targetDay = daysPerRun(rule.frequency) !== null ? anchor.day : (dom ?? anchor.day);
  const firstDay = Math.min(targetDay, daysInMonth(anchor.year, anchor.month));
  const shift = firstDay < anchor.day ? 1 : 0;
  const base =
    rule.frequency === 'monthly'
      ? anchor.year * 12 + anchor.month - 1 + shift
      : rule.frequency === 'yearly'
        ? anchor.year + shift
        : 0;
  return {
    frequency: rule.frequency,
    anchor,
    anchorDayNumber: dayNumber(anchor),
    targetDay,
    base,
    interval,
    count,
    endDate,
  };
}

function clamped(year: number, month: number, targetDay: number): string | null {
  if (year > MAX_YEAR) return null;
  return formatCalendarDate({ year, month, day: Math.min(targetDay, daysInMonth(year, month)) });
}

/**
 * Run `index` of the schedule without the end conditions (section 8.1). Null when the run falls
 * after the last schema year. Runs strictly increase with the index.
 */
function rawRun(c: CompiledRule, index: number): string | null {
  switch (c.frequency) {
    case 'daily':
    case 'weekly': {
      const days = c.anchorDayNumber + (daysPerRun(c.frequency) ?? 1) * c.interval * index;
      return days > MAX_DAY_NUMBER ? null : formatCalendarDate(fromDayNumber(days));
    }
    case 'monthly': {
      const monthIndex = c.base + c.interval * index;
      const year = Math.floor(monthIndex / 12);
      return clamped(year, (monthIndex % 12) + 1, c.targetDay);
    }
    case 'yearly':
      return clamped(c.base + c.interval * index, c.anchor.month, c.targetDay);
  }
}

/** Run `index` with the end conditions: null after `count` runs or after `end_date`. */
function boundedRun(c: CompiledRule, index: number): string | null {
  if (c.count !== null && index >= c.count) return null;
  const date = rawRun(c, index);
  if (date === null || (c.endDate !== null && date > c.endDate)) return null;
  return date;
}

/**
 * Smallest index whose raw run is on or after `date`, or null when no run is in range.
 * The estimate is at most one unit too low, so the loop runs at most twice. Long gaps cost
 * nothing extra.
 */
function firstIndexOnOrAfter(c: CompiledRule, date: string): number | null {
  const d = parseCalendarDate(date);
  let units: number;
  switch (c.frequency) {
    case 'daily':
    case 'weekly':
      units = Math.ceil((dayNumber(d) - c.anchorDayNumber) / (daysPerRun(c.frequency) ?? 1));
      break;
    case 'monthly':
      units = d.year * 12 + d.month - 1 - c.base;
      break;
    case 'yearly':
      units = d.year - c.base;
      break;
  }
  let index = Math.max(0, Math.floor(units / c.interval));
  for (;;) {
    const run = rawRun(c, index);
    if (run === null) return null;
    if (run >= date) return index;
    index += 1;
  }
}

/** Smallest index whose raw run is strictly after `date`, or null. */
function firstIndexAfter(c: CompiledRule, date: string): number | null {
  const index = firstIndexOnOrAfter(c, date);
  if (index === null) return null;
  return rawRun(c, index) === date ? index + 1 : index;
}

function assertLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > MAX_RECURRING_CATCH_UP) {
    throw new RecurrenceError(
      'LIMIT_INVALID',
      `limit ${String(limit)} is not an integer 0 to ${MAX_RECURRING_CATCH_UP}`,
    );
  }
}

/**
 * Date of run `index` (0 is the first run), or null when the schedule has ended by then
 * (`end_date`, `count`, or past the last schema year). Throws `RULE_INVALID`, `DATE_INVALID`.
 */
export function occurrenceDate(rule: RecurrenceRule, index: number): string | null {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw ruleError(`index ${String(index)} is not an integer 0 or more`);
  }
  return boundedRun(compileRule(rule), index);
}

/** Index of `date` in the schedule, or null when no run falls on that date. */
export function occurrenceIndex(rule: RecurrenceRule, date: string): number | null {
  const c = compileRule(rule);
  const index = firstIndexOnOrAfter(c, date);
  if (index === null) return null;
  return boundedRun(c, index) === date ? index : null;
}

/** True when a run of the schedule falls on `date`. */
export function isOccurrence(rule: RecurrenceRule, date: string): boolean {
  return occurrenceIndex(rule, date) !== null;
}

/**
 * Up to `limit` run dates strictly after `after`, in date order. `after` null starts at the
 * first run. For the form preview ("next 3 dates") and for catch-up.
 * `limit` is 0 to `MAX_RECURRING_CATCH_UP`.
 */
export function nextOccurrences(
  rule: RecurrenceRule,
  after: string | null,
  limit: number,
): string[] {
  assertLimit(limit);
  const c = compileRule(rule);
  const out: string[] = [];
  let index = after === null ? 0 : firstIndexAfter(c, after);
  while (index !== null && out.length < limit) {
    const date = boundedRun(c, index);
    if (date === null) break;
    out.push(date);
    index += 1;
  }
  return out;
}

/** First run date strictly after `after` (or the first run when null), or null after the end. */
export function nextOccurrence(rule: RecurrenceRule, after: string | null): string | null {
  return nextOccurrences(rule, after, 1)[0] ?? null;
}

/** The billing period of one run: from the run date to the day before the next run. */
export interface OccurrencePeriod {
  readonly start: string;
  /** Inclusive. The end conditions do not shorten it: the last run has a full period. */
  readonly end: string;
}

/**
 * Billing period of the run on `date` (04 Algorithms section 6.4, pro-rata).
 * Throws `NOT_AN_OCCURRENCE` when no run falls on `date`.
 */
export function occurrencePeriod(rule: RecurrenceRule, date: string): OccurrencePeriod {
  const c = compileRule(rule);
  const index = firstIndexOnOrAfter(c, date);
  if (index === null || boundedRun(c, index) !== date) {
    throw new RecurrenceError('NOT_AN_OCCURRENCE', `${date} is not a run date of the bill`);
  }
  const next = rawRun(c, index + 1);
  const end =
    next === null ? formatCalendarDate({ year: MAX_YEAR, month: 12, day: 31 }) : addDays(next, -1);
  return { start: date, end };
}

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

/**
 * Deterministic IDs for one run of a recurring bill (section 8.2, D06, I13).
 * A worker that runs twice for the same run makes the same IDs, so the push is idempotent by
 * event ID (D06) and the unique index on `(recurring_bill_id, occurrence_date)` holds (I13).
 *
 * The IDs are valid UUIDv7 strings (RFC 9562), so they pass the schema ID checks:
 * - `unix_ts_ms` (48 bits): midnight UTC of the run date. IDs of one bill sort by run date.
 * - version 7, variant `10`.
 * - `rand_a` (12 bits) and `rand_b` (62 bits): the first bits of SHA-256 over a versioned
 *   label, the ID kind, the group ID, the bill ID and the run date.
 * The group ID is part of the hash, so a bill ID copied into another group gives other IDs:
 * the event ID is a global primary key, and a copy must not block the first group's posts.
 */

/** Version label of the derivation. Change it only together with a data migration. */
const DERIVATION_LABEL = 'balance/recurrence/v1';

export type OccurrenceIdKind = 'event' | 'expense';

function assertId(value: string, what: string): void {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\u0000')) {
    throw new RecurrenceError('RULE_INVALID', `${what} is empty or holds a NUL character`);
  }
}

/**
 * Idempotency key of one run: `billId:YYYY-MM-DD` (section 8.2). Equal keys mean the same run.
 * Throws `DATE_INVALID` for an invalid date.
 */
export function occurrenceKey(billId: string, occurrenceDate: string): string {
  assertId(billId, 'bill ID');
  parseCalendarDate(occurrenceDate, 'occurrence date');
  return `${billId}:${occurrenceDate}`;
}

/**
 * Deterministic UUIDv7 for one run. Same inputs give the same ID on every machine.
 * Different kinds, groups, bills or dates give different IDs (up to a 74-bit hash collision).
 */
export function occurrenceUuid(
  kind: OccurrenceIdKind,
  groupId: string,
  billId: string,
  occurrenceDate: string,
): string {
  assertId(groupId, 'group ID');
  assertId(billId, 'bill ID');
  const date = parseCalendarDate(occurrenceDate, 'occurrence date');
  return derivedUuid(
    [DERIVATION_LABEL, kind, groupId, billId, occurrenceDate],
    dayNumber(date) * MS_PER_DAY,
  );
}

/** Event ID of the `expense.created` event for one run. */
export function occurrenceEventId(
  groupId: string,
  billId: string,
  occurrenceDate: string,
): EventId {
  return EventId.parse(occurrenceUuid('event', groupId, billId, occurrenceDate));
}

/** Expense ID (the event `entity_id`) of the expense for one run. */
export function occurrenceExpenseId(
  groupId: string,
  billId: string,
  occurrenceDate: string,
): ExpenseId {
  return ExpenseId.parse(occurrenceUuid('expense', groupId, billId, occurrenceDate));
}
