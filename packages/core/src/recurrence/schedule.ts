import type { Frequency } from '@balance/schema';
import {
  addDays,
  dayNumber,
  daysInMonth,
  formatCalendarDate,
  fromDayNumber,
  parseCalendarDate,
  type CalendarDate,
} from './calendar';
import { RecurrenceError } from './errors';
import { RECURRENCE_CATCH_UP_MAX, RECURRENCE_MAX_YEAR } from './limits';

const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'yearly'];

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
   * so no run is before the anchor. Weekly bills ignore it.
   */
  readonly day_of_month: number | null;
  /** Last date a run may have, inclusive. Null for no end. */
  readonly end_date: string | null;
  /** Runs every `interval` weeks, months or years. Default 1. */
  readonly interval?: number;
  /** Largest number of runs, counted from the anchor. Null or absent for no limit. */
  readonly count?: number | null;
}

/** A rule after validation, with the numbers that `rawRun` needs. Internal to this module. */
export interface CompiledRule {
  readonly frequency: Frequency;
  readonly anchor: CalendarDate;
  readonly anchorDayNumber: number;
  /** Day of the month that monthly and yearly runs aim for. */
  readonly targetDay: number;
  /** Month index (`year * 12 + month - 1`) or year of run 0. Unused for weekly. */
  readonly base: number;
  readonly interval: number;
  readonly count: number | null;
  readonly endDate: string | null;
}

const MAX_DAY_NUMBER = dayNumber({ year: RECURRENCE_MAX_YEAR, month: 12, day: 31 });

function ruleError(message: string): RecurrenceError {
  return new RecurrenceError('RULE_INVALID', message);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** Validates a rule. Throws `RULE_INVALID` or `DATE_INVALID`. */
export function compileRule(rule: RecurrenceRule): CompiledRule {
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
  const targetDay = rule.frequency === 'weekly' ? anchor.day : (dom ?? anchor.day);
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
  if (year > RECURRENCE_MAX_YEAR) return null;
  return formatCalendarDate({ year, month, day: Math.min(targetDay, daysInMonth(year, month)) });
}

/**
 * Run `index` of the schedule without the end conditions (section 8.1). Null when the run falls
 * after the last schema year. Runs strictly increase with the index.
 */
function rawRun(c: CompiledRule, index: number): string | null {
  switch (c.frequency) {
    case 'weekly': {
      const days = c.anchorDayNumber + 7 * c.interval * index;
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
export function boundedRun(c: CompiledRule, index: number): string | null {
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
export function firstIndexOnOrAfter(c: CompiledRule, date: string): number | null {
  const d = parseCalendarDate(date);
  let units: number;
  switch (c.frequency) {
    case 'weekly':
      units = Math.ceil((dayNumber(d) - c.anchorDayNumber) / 7);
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
export function firstIndexAfter(c: CompiledRule, date: string): number | null {
  const index = firstIndexOnOrAfter(c, date);
  if (index === null) return null;
  return rawRun(c, index) === date ? index + 1 : index;
}

export function assertLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > RECURRENCE_CATCH_UP_MAX) {
    throw new RecurrenceError(
      'LIMIT_INVALID',
      `limit ${String(limit)} is not an integer 0 to ${RECURRENCE_CATCH_UP_MAX}`,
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
 * `limit` is 0 to `RECURRENCE_CATCH_UP_MAX`.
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
    next === null
      ? formatCalendarDate({ year: RECURRENCE_MAX_YEAR, month: 12, day: 31 })
      : addDays(next, -1);
  return { start: date, end };
}
