import { CodedError } from './money/errors';
import {
  EventId,
  ExpenseId,
  type Frequency,
  isKnownTimeZone,
  MAX_RECURRING_CATCH_UP,
  MAX_YEAR,
  MIN_YEAR,
} from '@balance/schema';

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
export class RecurrenceError extends CodedError<RecurrenceErrorCode> {
  override name = 'RecurrenceError';
}

/**
 * Calendar date maths on `YYYY-MM-DD` dates (G6). No time of day and no time zone takes part,
 * so clock changes (DST) and zone offsets cannot move a date (section 8.1).
 * Day numbers count days since 1970-01-01 in the proleptic Gregorian calendar. `Date.UTC` only
 * maps a date to its day number: UTC has no clock changes, so the result is an exact integer.
 */

/** One calendar date as numbers. `month` is 1 to 12. */
interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const MS_PER_DAY = 86_400_000;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a leap year of the Gregorian calendar. */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Number of days in a month. `month` is 1 to 12. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

export function formatCalendarDate(date: CalendarDate): string {
  return `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;
}

/**
 * Parses a `YYYY-MM-DD` date in the schema year range (F6). Throws `DATE_INVALID` for another
 * shape, a day that the month does not have (2027-02-29), or a year out of range.
 */
export function parseCalendarDate(text: string, what = 'date'): CalendarDate {
  const match = typeof text === 'string' ? DATE_PATTERN.exec(text) : null;
  if (match === null) {
    throw new RecurrenceError('DATE_INVALID', `${what} is not a date YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    throw new RecurrenceError(
      'DATE_INVALID',
      `${what} ${text} is not in the years ${MIN_YEAR} to ${MAX_YEAR}`,
    );
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new RecurrenceError('DATE_INVALID', `${what} ${text} is not a calendar date`);
  }
  return { year, month, day };
}

/** Day number of a calendar date: days since 1970-01-01. */
export function dayNumber(date: CalendarDate): number {
  return Date.UTC(date.year, date.month - 1, date.day) / MS_PER_DAY;
}

/** Calendar date of a day number. */
export function fromDayNumber(days: number): CalendarDate {
  const d = new Date(days * MS_PER_DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Adds a number of days (may be negative) to a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  return formatCalendarDate(fromDayNumber(dayNumber(parseCalendarDate(date)) + days));
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    if (typeof timeZone !== 'string' || !isKnownTimeZone(timeZone)) {
      throw new RecurrenceError('TIME_ZONE_UNKNOWN', `unknown time zone ${String(timeZone)}`);
    }
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Local calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28, section 8.1).
 * `now` is a `Date` or epoch milliseconds; the caller passes the clock, so this stays pure.
 * Throws `TIME_ZONE_UNKNOWN` for a zone that `Intl` rejects and `DATE_INVALID` for an invalid
 * instant.
 */
export function localDate(timeZone: string, now: Date | number): string {
  const ms = typeof now === 'number' ? now : now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(ms)) {
    throw new RecurrenceError('DATE_INVALID', 'now is not a valid instant');
  }
  const parts = formatterFor(timeZone).formatToParts(ms);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return formatCalendarDate({ year: part('year'), month: part('month'), day: part('day') });
}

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
interface CompiledRule {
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
  if (year > MAX_YEAR) return null;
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
 * SHA-256 (FIPS 180-4) of a UTF-8 string, synchronous and without dependencies.
 * Core runs in the browser and on the server (D17); Web Crypto is async and `node:crypto` is
 * server only, so this small version keeps ID derivation pure and synchronous.
 * For short inputs only (IDs and dates); it is not tuned for large data.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** SHA-256 digest of the UTF-8 bytes of `text`: 32 bytes. */
export function sha256(text: string): Uint8Array {
  const data = new TextEncoder().encode(text);
  const blocks = Math.ceil((data.length + 9) / 64);
  const padded = new Uint8Array(blocks * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = data.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 0x1_0000_0000));
  view.setUint32(padded.length - 4, bits >>> 0);

  const h = H0.slice();
  const w = new Uint32Array(64);
  for (let block = 0; block < blocks; block += 1) {
    for (let t = 0; t < 16; t += 1) w[t] = view.getUint32(block * 64 + t * 4);
    for (let t = 16; t < 64; t += 1) {
      const a = w[t - 15] as number;
      const b = w[t - 2] as number;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[t] = ((w[t - 16] as number) + s0 + (w[t - 7] as number) + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let t = 0; t < 64; t += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + (K[t] as number) + (w[t] as number)) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    const next = [a, b, c, d, e, f, g, hh];
    for (let i = 0; i < 8; i += 1) h[i] = ((h[i] as number) + (next[i] as number)) | 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, (h[i] as number) >>> 0);
  return out;
}

/**
 * A valid UUIDv7 (RFC 9562) derived from SHA-256 over `parts` joined by NUL characters: the 48-bit
 * `unix_ts_ms` is `ms`, version 7 and variant `10` are fixed, and `rand_a` and `rand_b` (74 bits)
 * are the first bits of the digest. Same inputs give the same ID on every machine.
 */
export function derivedUuid(parts: readonly string[], ms: number): string {
  const digest = sha256(parts.join('\u0000'));
  const bytes = new Uint8Array(16);
  let time = ms;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = 0x70 | ((digest[0] as number) & 0x0f);
  bytes[7] = digest[1] as number;
  bytes[8] = 0x80 | ((digest[2] as number) & 0x3f);
  bytes.set(digest.subarray(3, 10), 9);
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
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
