import { at, defined, ownEntry } from './lookup';
import { CodedError } from './money/errors';
import {
  MAX_RATE_LENGTH,
  MAX_RATE_LOOKBACK_DAYS,
  MAX_RATE_POWER_OF_TEN,
  MAX_RATE_SIGNIFICANT_DIGITS,
  MIN_RATE_POWER_OF_TEN,
  type RateSource,
} from '@balance/schema';
import { divRound } from './money/rounding';
import { assertCurrencyCode, currencyExponent } from './money/currency';
import { MONEY_MAX_ABS } from './money/limits';
import { assertAmount } from './money/money';
import { allocate } from './money/allocate';
import {
  dayNumber,
  formatCalendarDate,
  fromDayNumber,
  parseCalendarDate,
  RecurrenceError,
} from './calendar';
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
export class FxError extends CodedError<FxErrorCode> {
  override name = 'FxError';
}

/** Most days that `lockRate` looks back from the expense date (D12). */
export const FX_LOOKBACK_DAYS = MAX_RATE_LOOKBACK_DAYS;

/** The rate of a currency against itself (04 Algorithms section 4.2). */
export const SAME_CURRENCY_RATE = '1';

/** 10 to the power `n` as a `bigint`. `n` is 0 or more. */
function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/**
 * An exact positive decimal rate: `mantissa / 10^scale` (04 Algorithms section 4.2, G2, G3).
 * Canonical form: `mantissa > 0`, `scale >= 0`, and no trailing zero in the mantissa while
 * `scale > 0`. So two equal rates have equal fields.
 */
export interface DecimalRate {
  readonly mantissa: bigint;
  readonly scale: number;
}

/** Same pattern as the schema `Rate`: plain digits, an optional fraction, no sign or exponent. */
const RATE_PATTERN = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

function digitCount(value: bigint): number {
  return value.toString().length;
}

/** Drops trailing zeros of the mantissa while the scale allows it. */
function canonical(mantissa: bigint, scale: number): DecimalRate {
  let m = mantissa;
  let s = scale;
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s -= 1;
  }
  return { mantissa: m, scale: s };
}

/**
 * Throws `RATE_OUT_OF_RANGE` unless `10^MIN <= rate < 10^MAX` (schema limits
 * `MIN_RATE_POWER_OF_TEN`, `MAX_RATE_POWER_OF_TEN`).
 */
function assertRateRange(rate: DecimalRate, what: string): void {
  const { mantissa: m, scale: s } = rate;
  // rate >= 10^MIN  <=>  m * 10^-MIN >= 10^s (MIN is negative).
  const tooSmall = m * pow10(-MIN_RATE_POWER_OF_TEN) < pow10(s);
  // rate < 10^MAX  <=>  m < 10^(MAX + s).
  const tooLarge = m >= pow10(MAX_RATE_POWER_OF_TEN + s);
  if (tooSmall || tooLarge) {
    throw new FxError(
      'RATE_OUT_OF_RANGE',
      `${what} is not from 1e${MIN_RATE_POWER_OF_TEN} to below 1e${MAX_RATE_POWER_OF_TEN}`,
    );
  }
}

/** Number of significant digits of a canonical rate. Integer trailing zeros count, as in the schema. */
function significantDigits(rate: DecimalRate): number {
  return digitCount(rate.mantissa);
}

/**
 * Parses a rate decimal string exactly, digit by digit (no floating point).
 * Throws `RATE_INVALID` for a non-string, a string over the schema length, another shape than
 * the schema `Rate` pattern, zero, or more than 10 significant digits; throws
 * `RATE_OUT_OF_RANGE` for an absurd rate (see the schema rate limits).
 */
export function parseRate(text: string): DecimalRate {
  if (typeof text !== 'string' || text.length > MAX_RATE_LENGTH) {
    throw new FxError('RATE_INVALID', `rate is not a string of at most ${MAX_RATE_LENGTH}`);
  }
  if (!RATE_PATTERN.test(text)) {
    throw new FxError('RATE_INVALID', 'rate is not a plain decimal string');
  }
  const dot = text.indexOf('.');
  const whole = dot === -1 ? text : text.slice(0, dot);
  const fraction = dot === -1 ? '' : text.slice(dot + 1);
  const rate = canonical(BigInt(whole + fraction), fraction.length);
  if (rate.mantissa === 0n) {
    throw new FxError('RATE_INVALID', 'rate must be greater than 0');
  }
  if (significantDigits(rate) > MAX_RATE_SIGNIFICANT_DIGITS) {
    throw new FxError(
      'RATE_INVALID',
      `rate has more than ${MAX_RATE_SIGNIFICANT_DIGITS} significant digits`,
    );
  }
  assertRateRange(rate, 'rate');
  return rate;
}

/**
 * Formats a rate as a canonical plain decimal string: no exponent, no trailing fraction zeros,
 * no trailing dot. Examples: 1 gives "1", 0.8571 gives "0.8571", 1500 gives "1500".
 */
export function formatRate(rate: DecimalRate): string {
  const { mantissa, scale } = canonical(rate.mantissa, rate.scale);
  if (mantissa <= 0n) throw new FxError('RATE_INVALID', 'rate must be greater than 0');
  if (scale === 0) return mantissa.toString();
  const digits = mantissa.toString().padStart(scale + 1, '0');
  const cut = digits.length - scale;
  return `${digits.slice(0, cut)}.${digits.slice(cut)}`;
}

/** Parses and formats a rate, so equal rates give equal strings ("0.8600" gives "0.86"). */
export function normalizeRate(text: string): string {
  return formatRate(parseRate(text));
}

/** True when two rate strings have the same value ("0.86" and "0.8600"). Both must parse. */
export function ratesEqual(a: string, b: string): boolean {
  const x = parseRate(a);
  const y = parseRate(b);
  return x.mantissa === y.mantissa && x.scale === y.scale;
}

/**
 * Rounds the exact positive rational `numerator / denominator` once to 10 significant digits,
 * half to even (04 Algorithms sections 4.2 and 4.6). Throws `RATE_INVALID` unless both are
 * positive, and `RATE_OUT_OF_RANGE` when the rounded rate is absurd.
 */
export function roundRate(numerator: bigint, denominator: bigint): DecimalRate {
  if (numerator <= 0n || denominator <= 0n) {
    throw new FxError(
      'RATE_INVALID',
      'a rate ratio must have a positive numerator and denominator',
    );
  }
  const digits = MAX_RATE_SIGNIFICANT_DIGITS;
  const low = pow10(digits - 1);
  const high = pow10(digits);
  // Shift k so that floor(n * 10^k / d) has exactly `digits` digits. The first guess is off by
  // at most one; the loop corrects it.
  let k = digits - (digitCount(numerator) - digitCount(denominator));
  const scaledFloor = (shift: number): bigint =>
    shift >= 0
      ? (numerator * pow10(shift)) / denominator
      : numerator / (denominator * pow10(-shift));
  for (;;) {
    const q = scaledFloor(k);
    if (q >= high) k -= 1;
    else if (q < low) k += 1;
    else break;
  }
  // A round up can give 10^digits (one digit more). No carry step is needed: `canonical` drops
  // its trailing zeros, and a negative k multiplies them back, so the value and its canonical
  // form are the same either way.
  const mantissa =
    k >= 0
      ? divRound(numerator * pow10(k), denominator, 'halfEven')
      : divRound(numerator, denominator * pow10(-k), 'halfEven');
  const rate = k >= 0 ? canonical(mantissa, k) : { mantissa: mantissa * pow10(-k), scale: 0 };
  assertRateRange(rate, 'computed rate');
  return rate;
}

/** The rate for the opposite direction, `1 / rate`, rounded once (section 4.6). */
export function invertRate(rate: DecimalRate): DecimalRate {
  return roundRate(pow10(rate.scale), rate.mantissa);
}

/**
 * Cross rate X to Y through a pivot P (section 4.6): `r(Y) / r(X)`, where `r(C)` is C units for
 * 1 P. Computed exactly, then rounded once.
 */
export function crossRate(pivotToFrom: DecimalRate, pivotToTo: DecimalRate): DecimalRate {
  return roundRate(
    pivotToTo.mantissa * pow10(pivotToFrom.scale),
    pivotToFrom.mantissa * pow10(pivotToTo.scale),
  );
}

/**
 * Converts `amount` minor units of `from` into minor units of `to` with the exact rational rate
 * `numerator / denominator` (`to` major units for 1 `from` major unit). Section 4.3:
 * `round(amount x rate x 10^(eTo - eFrom))`, half away from zero, computed with `bigint` only.
 * Use it for a rate that is not a stored decimal, such as the exact inverse `1 / r`.
 * Throws `MoneyError` for an invalid amount or unknown currency, `RATE_INVALID` for a ratio
 * that is not positive, and `CONVERSION_OUT_OF_RANGE` when the result exceeds the money range.
 */
export function convertMinorExact(
  amount: number,
  numerator: bigint,
  denominator: bigint,
  from: string,
  to: string,
): number {
  assertAmount(amount);
  if (numerator <= 0n || denominator <= 0n) {
    throw new FxError(
      'RATE_INVALID',
      'a rate ratio must have a positive numerator and denominator',
    );
  }
  const shift = currencyExponent(to) - currencyExponent(from);
  const n = BigInt(amount) * numerator * (shift > 0 ? pow10(shift) : 1n);
  const d = denominator * (shift < 0 ? pow10(-shift) : 1n);
  const result = divRound(n, d, 'halfAwayFromZero');
  const max = BigInt(MONEY_MAX_ABS);
  if (result > max || result < -max) {
    throw new FxError('CONVERSION_OUT_OF_RANGE', `converted amount exceeds ${MONEY_MAX_ABS}`);
  }
  // `+ 0` turns a negative zero into 0.
  return Number(result) + 0;
}

/**
 * Converts `amount` minor units of `from` into minor units of `to` with a stored rate (section
 * 4.3): the total of an expense, converted once. A string rate goes through `parseRate`.
 * Converting 0 gives 0; `convert(-a) == -convert(a)`; the result never decreases as `amount` grows.
 */
export function convertMinor(
  amount: number,
  rate: string | DecimalRate,
  from: string,
  to: string,
): number {
  const r = typeof rate === 'string' ? parseRate(rate) : rate;
  return convertMinorExact(amount, r.mantissa, pow10(r.scale), from, to);
}

/** A payer or share line in the original currency. */
export interface OriginalLine<Id extends string = string> {
  readonly member_id: Id;
  readonly amount: number;
}

/** A payer or share line with its base amount, as stored on the expense. */
export interface ConvertedLine<Id extends string = string> {
  readonly member_id: Id;
  readonly amount: number;
  readonly base_amount: number;
}

/**
 * Splits `baseAmount` over `lines` in proportion to their original amounts with `allocate`
 * (section 4.3, D10): parts sum to `baseAmount` exactly, ties go to the lower member ID.
 * Original amounts are weights by absolute value; a negative total (refund, D31) gives the
 * mirror of the positive result. Requirements: lines sum to `amount` (not 0) and none has the
 * opposite sign; otherwise `LINES_INVALID`.
 */
export function allocateBaseLines<Id extends string>(
  amount: number,
  baseAmount: number,
  lines: readonly OriginalLine<Id>[],
): ConvertedLine<Id>[] {
  assertAmount(amount);
  assertAmount(baseAmount);
  if (amount === 0) throw new FxError('LINES_INVALID', 'amount is 0');
  if (lines.length === 0) throw new FxError('LINES_INVALID', 'there are no lines');
  let sum = 0n;
  for (const line of lines) {
    assertAmount(line.amount);
    if (line.amount !== 0 && line.amount > 0 !== amount > 0) {
      throw new FxError('LINES_INVALID', `line of ${line.member_id} has the wrong sign`);
    }
    sum += BigInt(line.amount);
  }
  if (sum !== BigInt(amount)) {
    throw new FxError('LINES_INVALID', `lines sum to ${sum}, not ${amount}`);
  }
  const parts = allocate(
    baseAmount,
    lines.map((l) => l.member_id),
    lines.map((l) => Math.abs(l.amount)),
  );
  return lines.map((line, i) => ({
    member_id: line.member_id,
    amount: line.amount,
    base_amount: at(parts, i),
  }));
}

/** Inputs of `convertExpenseLines`. */
export interface ConvertExpenseInput<Id extends string = string> {
  /** Expense total in minor units of `currency`. Negative for a refund. */
  readonly amount: number;
  readonly currency: string;
  readonly baseCurrency: string;
  /** Base units for 1 original unit. Must be "1" (by value) when the currencies are the same. */
  readonly rate: string | DecimalRate;
  readonly payers: readonly OriginalLine<Id>[];
  readonly shares: readonly OriginalLine<Id>[];
}

/** Base values of an expense: the total and every payer and share line. */
export interface ConvertedExpense<Id extends string = string> {
  readonly base_amount: number;
  readonly payers: ConvertedLine<Id>[];
  readonly shares: ConvertedLine<Id>[];
}

/**
 * Converts an expense to the base currency (section 4.3): the total once with `convertMinor`,
 * then payer lines and share lines each with `allocateBaseLines` in proportion to the original
 * lines. Never converts a line on its own, so each list sums to `base_amount` exactly. Item
 * splits need nothing more: their shares are ordinary share lines. Throws `RATE_INVALID` for a
 * rate other than 1 between equal currencies.
 */
export function convertExpenseLines<Id extends string>(
  input: ConvertExpenseInput<Id>,
): ConvertedExpense<Id> {
  const rate = typeof input.rate === 'string' ? parseRate(input.rate) : input.rate;
  if (input.currency === input.baseCurrency && rate.mantissa !== 10n ** BigInt(rate.scale)) {
    throw new FxError('RATE_INVALID', 'the rate between equal currencies must be 1');
  }
  const base = convertMinor(input.amount, rate, input.currency, input.baseCurrency);
  return {
    base_amount: base,
    payers: allocateBaseLines(input.amount, base, input.payers),
    shares: allocateBaseLines(input.amount, base, input.shares),
  };
}

/**
 * Published provider rates (D12). The provider quotes every currency against one pivot (EUR for
 * Frankfurter): `days[date][C]` is C units for 1 pivot unit, published for `date`. The pivot
 * itself needs no entry. Dates are `YYYY-MM-DD`; a day without publication has no key.
 */
export interface RateTable {
  readonly pivot: string;
  readonly days: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface LockRateInput {
  readonly table: RateTable;
  /** Expense date in the group time zone (D11, G6). */
  readonly expenseDate: string;
  readonly from: string;
  readonly to: string;
  /** Days to look back, 0 to `FX_LOOKBACK_DAYS` (default). 0 means the expense date only. */
  readonly lookBackDays?: number;
}

/** A usable rate, its source, and the date of the published rate (null for a manual rate). */
export interface LockedRate {
  readonly status: 'locked';
  /** Canonical decimal string (`formatRate`), base units for 1 original unit. */
  readonly rate: string;
  readonly source: RateSource;
  readonly rateDate: string | null;
}

/**
 * Why no rate could be locked. The caller falls back to a manual or a provisional rate.
 * - `NO_RATE_IN_WINDOW`: no day in the look-back window has both currencies.
 * - `RATE_OUT_OF_RANGE`: the cross rate of the nearest such day is absurd (schema rate limits).
 */
export interface MissingRate {
  readonly status: 'missing';
  readonly reason: 'NO_RATE_IN_WINDOW' | 'RATE_OUT_OF_RANGE';
}

export type RateLock = LockedRate | MissingRate;

const ONE: DecimalRate = { mantissa: 1n, scale: 0 };

function dayOf(text: string, what: string): number {
  try {
    return dayNumber(parseCalendarDate(text, what));
  } catch (error) {
    if (error instanceof RecurrenceError) throw new FxError('RATE_DATE_INVALID', error.message);
    throw error;
  }
}

function assertCurrencies(table: RateTable, from: string, to: string): void {
  assertCurrencyCode(from);
  assertCurrencyCode(to);
  assertCurrencyCode(table.pivot);
}

/** Rate of `currency` against the pivot on `date`, or undefined when it was not published. */
function pivotRate(table: RateTable, date: string, currency: string): DecimalRate | undefined {
  if (currency === table.pivot) return ONE;
  const day = ownEntry(table.days, date);
  const text = day === undefined ? undefined : ownEntry(day, currency);
  if (text === undefined) return undefined;
  try {
    return parseRate(text);
  } catch (error) {
    if (error instanceof FxError) {
      throw new FxError('RATE_TABLE_INVALID', `${currency} on ${date}: ${error.message}`);
    }
    throw error;
  }
}

/** The canonical cross rate, or null when it is out of the schema rate range. */
function crossRateOrNull(fromRate: DecimalRate, toRate: DecimalRate): string | null {
  try {
    return formatRate(crossRate(fromRate, toRate));
  } catch (error) {
    if (error instanceof FxError && error.code === 'RATE_OUT_OF_RANGE') return null;
    throw error;
  }
}

/**
 * Locks the rate of an expense on its date (D11, D12, sections 4.2 and 4.6).
 * - Same currency: rate "1" on the expense date, without the table.
 * - Else the rate of the expense date; on a day without publication (weekend, holiday) the
 *   latest earlier day within the look-back window that has both currencies.
 * - Cross rates through the pivot are exact rationals, rounded once to 10 significant digits,
 *   half to even. Published days after the expense date are never used.
 * Returns `missing` when there is no usable rate; the caller then asks for a manual rate or uses
 * a provisional one (D13). Throws `MoneyError` `CURRENCY_UNKNOWN`, `RATE_DATE_INVALID` for a bad
 * date or window, and `RATE_TABLE_INVALID` for a published value that is not a valid rate.
 */
export function lockRate(input: LockRateInput): RateLock {
  const { table, from, to } = input;
  assertCurrencies(table, from, to);
  const lookBack = input.lookBackDays ?? FX_LOOKBACK_DAYS;
  if (!Number.isSafeInteger(lookBack) || lookBack < 0 || lookBack > FX_LOOKBACK_DAYS) {
    throw new FxError('RATE_DATE_INVALID', `look-back is not 0 to ${FX_LOOKBACK_DAYS} days`);
  }
  const expenseDay = dayOf(input.expenseDate, 'expense date');
  if (from === to) {
    return {
      status: 'locked',
      rate: SAME_CURRENCY_RATE,
      source: 'provider',
      rateDate: input.expenseDate,
    };
  }
  for (let back = 0; back <= lookBack; back++) {
    const date = formatCalendarDate(fromDayNumber(expenseDay - back));
    const fromRate = pivotRate(table, date, from);
    const toRate = pivotRate(table, date, to);
    if (fromRate === undefined || toRate === undefined) continue;
    const rate = crossRateOrNull(fromRate, toRate);
    if (rate === null) return { status: 'missing', reason: 'RATE_OUT_OF_RANGE' };
    return { status: 'locked', rate, source: 'provider', rateDate: date };
  }
  return { status: 'missing', reason: 'NO_RATE_IN_WINDOW' };
}

/**
 * True when `rateDate` is a date that `lockRate` can give for `expenseDate` (D12): on or before
 * the expense date and at most `FX_LOOKBACK_DAYS` days before it (weekends, holidays). False for
 * a date that is not a calendar date. A provider rate (a recurring run, a rate confirmation)
 * must pass it; a provisional rate need not (`nearestCachedRate` has no window).
 */
export function rateDateInWindow(rateDate: string, expenseDate: string): boolean {
  let rateDay: number;
  let expenseDay: number;
  try {
    rateDay = dayOf(rateDate, 'rate date');
    expenseDay = dayOf(expenseDate, 'expense date');
  } catch (error) {
    if (error instanceof FxError) return false;
    throw error;
  }
  return rateDay <= expenseDay && expenseDay - rateDay <= FX_LOOKBACK_DAYS;
}

export interface ChooseRateInput {
  /** A rate the user typed. It always wins (D11, section 4.2). */
  readonly manual?: string | null;
  readonly lock: RateLock;
  /**
   * Last cached rate of an offline device (D13, `nearestCachedRate`), used only when the lock is
   * missing or not final yet (`rateIsFinal`). The caller passes the lock as missing then.
   */
  readonly provisional?: { readonly rate: string; readonly rateDate: string | null } | null;
}

/**
 * Picks the rate an expense stores: manual, else the provider lock, else provisional, else
 * missing (the UI must ask for a manual rate). Every rate is checked with `parseRate` and
 * returned in canonical form. Throws `RATE_INVALID` or `RATE_OUT_OF_RANGE` for a bad manual or
 * provisional rate.
 */
export function chooseRate(input: ChooseRateInput): RateLock {
  if (input.manual !== undefined && input.manual !== null) {
    return {
      status: 'locked',
      rate: formatRate(parseRate(input.manual)),
      source: 'manual',
      rateDate: null,
    };
  }
  if (input.lock.status === 'locked') return input.lock;
  const provisional = input.provisional;
  if (provisional !== undefined && provisional !== null) {
    return {
      status: 'locked',
      rate: formatRate(parseRate(provisional.rate)),
      source: 'provisional',
      rateDate: provisional.rateDate,
    };
  }
  return input.lock;
}

/** True when `day` publishes both currencies (the pivot needs no entry, only the day). */
function publishesPair(table: RateTable, date: string, from: string, to: string): boolean {
  return pivotRate(table, date, from) !== undefined && pivotRate(table, date, to) !== undefined;
}

/**
 * True when the provider lock of `expenseDate` can no longer change (D11, D12, D13): the table
 * has a day on or after the expense date that publishes both currencies. Before that, the
 * expense date may still get its own rate (today before publication), so a lock from an earlier
 * day is only provisional. A weekend or holiday becomes final with the next published day, and
 * its lock is then the latest earlier rate, as section 4.2 says. Same currency is always final.
 * Throws `RATE_DATE_INVALID` for a bad date and `RATE_TABLE_INVALID` for a bad table value.
 */
export function rateIsFinal(
  table: RateTable,
  expenseDate: string,
  from: string,
  to: string,
): boolean {
  dayOf(expenseDate, 'expense date');
  if (from === to) return true;
  for (const date of Object.keys(table.days)) {
    if (date >= expenseDate && publishesPair(table, date, from, to)) return true;
  }
  return false;
}

/** A rate from a device cache, with the published date it comes from. */
export interface CachedRate {
  readonly rate: string;
  readonly rateDate: string;
}

/**
 * The last cached rate for an offline or early expense (D13): the cross rate of the latest day
 * on or before `expenseDate` that publishes both currencies, with no look-back limit; when the
 * cache holds only later days, the earliest of them. Null when no day has both currencies or the
 * nearest one gives an absurd rate. The caller marks the result `provisional`.
 * Throws `MoneyError` `CURRENCY_UNKNOWN`, `RATE_DATE_INVALID`, and `RATE_TABLE_INVALID`.
 */
export function nearestCachedRate(
  table: RateTable,
  expenseDate: string,
  from: string,
  to: string,
): CachedRate | null {
  assertCurrencies(table, from, to);
  dayOf(expenseDate, 'expense date');
  if (from === to) return { rate: SAME_CURRENCY_RATE, rateDate: expenseDate };
  let before: string | null = null;
  let after: string | null = null;
  for (const date of Object.keys(table.days)) {
    if (!publishesPair(table, date, from, to)) continue;
    if (date <= expenseDate) {
      if (before === null || date > before) before = date;
    } else if (after === null || date < after) {
      after = date;
    }
  }
  const date = before ?? after;
  if (date === null) return null;
  const rate = crossRateOrNull(
    defined(pivotRate(table, date, from), `${from} rate`),
    defined(pivotRate(table, date, to), `${to} rate`),
  );
  return rate === null ? null : { rate, rateDate: date };
}
