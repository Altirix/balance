import { t } from '../../../i18n';
import { currencyPrefix } from '../../currency/format';

/**
 * The values of the expense search (project file balance-design/build/search-syntax.md): folded
 * words, dates and amounts; how a chip shows them, and how an operator writes them back.
 */

/** Lower case with accents removed, so "Café" and "cafe" are the same. */
export function foldText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** A name or label as the search compares it: folded, with hyphens for spaces. */
export function handleOf(text: string): string {
  return foldText(text).trim().replace(/\s+/g, '-');
}

/* Dates */

/** Days from `from` to `to`, both `YYYY-MM-DD` and both included. */
export interface DaySpan {
  from: string;
  to: string;
}

/** A day or a month named without a year (`3 dec`, `march`). */
interface Yearless {
  month: number;
  day: number | null;
}

/** A date as written: its days, or a day or month that takes its year from elsewhere. */
export type DateRead = DaySpan | Yearless;

const MONTHS =
  'january february march april may june july august september october november december'.split(
    ' ',
  );

/** Years a date may have. */
const MIN_YEAR = 1900;
const MAX_YEAR = 2099;

/** The open ends of "since 3 dec" and "until 3 dec": before and after every expense. */
export const FIRST_DAY = '0001-01-01';
export const LAST_DAY = '9999-12-31';

const pad2 = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const yearOf = (day: string) => Number(day.slice(0, 4));
const monthName = (day: string) => t.search.months[Number(day.slice(5, 7)) - 1] ?? '';
const isYear = (y: number) => y >= MIN_YEAR && y <= MAX_YEAR;

/** `day` moved by `days`. */
export function addDays(day: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return iso(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

function daySpan(y: number, m: number, d: number): DaySpan | null {
  if (!isYear(y) || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return { from: iso(y, m, d), to: iso(y, m, d) };
}

function monthSpan(y: number, m: number): DaySpan | null {
  if (!isYear(y) || m < 1 || m > 12) return null;
  return { from: iso(y, m, 1), to: iso(y, m, daysIn(y, m)) };
}

const yearSpan = (y: number) => (isYear(y) ? { from: iso(y, 1, 1), to: iso(y, 12, 31) } : null);

/** A day or month with no year, when it exists in some year (2000 has a 29 February). */
function yearless(month: number, day: number | null): Yearless | null {
  return daySpan(2000, month, day ?? 1) === null ? null : { month, day };
}

/** A month by its name or its first three or more letters. */
function monthOf(word: string): number | null {
  const i = word.length < 3 ? -1 : MONTHS.findIndex((name) => name.startsWith(word));
  return i < 0 ? null : i + 1;
}

type DateShape = (numbers: readonly number[], month: number) => DateRead | null;

/**
 * The ways a date is written, by the kinds of its parts in order: Y a 4-digit year, N a number of
 * one or two digits, M a month name. `3dec2026`, `3-dec-2026` and `3 dec 2026` are all NMY.
 */
const DATE_SHAPES: Readonly<Record<string, DateShape>> = {
  Y: ([y = 0]) => yearSpan(y),
  M: (_, m) => yearless(m, null),
  MY: ([y = 0], m) => monthSpan(y, m),
  NM: ([d = 0], m) => yearless(m, d),
  MN: ([d = 0], m) => yearless(m, d),
  NMY: ([d = 0, y = 0], m) => daySpan(y, m, d),
  MNY: ([d = 0, y = 0], m) => daySpan(y, m, d),
  YN: ([y = 0, m = 0]) => monthSpan(y, m),
  YNN: ([y = 0, m = 0, d = 0]) => daySpan(y, m, d),
  NY: ([m = 0, y = 0]) => monthSpan(y, m),
  NN: ([d = 0, m = 0]) => yearless(m, d),
  NNN: ([d = 0, m = 0, y = 0]) => daySpan(2000 + y, m, d),
  NNY: ([d = 0, m = 0, y = 0]) => daySpan(y, m, d),
};

/** The numbers and names of a date word: `3rd-dec-2026` and `3dec2026` give 3, dec, 2026. */
function partsOf(word: string): string[] {
  return word
    .replace(/^(\d{1,2})(?:st|nd|rd|th)$/, '$1')
    .split(/[-/]|(?<=\d)(?=\p{L})|(?<=\p{L})(?=\d)/u)
    .filter((part) => part !== '');
}

/**
 * A date of one or more folded words (`2026-03-12`, `12/03`, `mar 2026`, `march 12`), or null.
 * A date of numbers only is one word, so "12 2026" is two words and not December.
 */
export function readDate(words: readonly string[]): DateRead | null {
  const parts = words.map(partsOf);
  if (parts.some((p) => p.length === 0)) return null;
  let shape = '';
  let month = 0;
  const numbers: number[] = [];
  for (const part of parts.flat()) {
    const kind = /^\d{4}$/.test(part) ? 'Y' : /^\d{1,2}$/.test(part) ? 'N' : 'M';
    if (kind !== 'M') numbers.push(Number(part));
    else if (month === 0) month = monthOf(part) ?? -1;
    else month = -1;
    shape += kind;
  }
  if (month < 0 || (month === 0 && words.length > 1)) return null;
  return DATE_SHAPES[shape]?.(numbers, month) ?? null;
}

/** The days of `date` in year `y`, when that day exists. */
export function spanIn(date: DateRead, y: number): DaySpan | null {
  if ('from' in date) return date;
  return date.day === null ? monthSpan(y, date.month) : daySpan(y, date.month, date.day);
}

/** A date with no year on its most recent year that has started by `today`. */
export function latest(date: DateRead, today: string): DaySpan | null {
  if ('from' in date) return date;
  for (let y = yearOf(today); y >= MIN_YEAR; y -= 1) {
    const span = spanIn(date, y);
    if (span !== null && span.from <= today) return span;
  }
  return null;
}

/** Monday of the week of `today`, moved by `weeks`. */
function weekOf(today: string, weeks: number): DaySpan {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const from = addDays(monday, weeks * 7);
  return { from, to: addDays(from, 6) };
}

function monthAround(today: string, months: number): DaySpan {
  const at = new Date(Date.UTC(yearOf(today), Number(today.slice(5, 7)) - 1 + months, 1));
  const [y, m] = [at.getUTCFullYear(), at.getUTCMonth() + 1];
  return { from: iso(y, m, 1), to: iso(y, m, daysIn(y, m)) };
}

const yearAround = (today: string, years: number) => ({
  from: `${yearOf(today) + years}-01-01`,
  to: `${yearOf(today) + years}-12-31`,
});

/** Days named by words, around `today`. A week starts on Monday. */
export const RELATIVE_DAYS = {
  today: (today) => ({ from: today, to: today }),
  yesterday: (today) => ({ from: addDays(today, -1), to: addDays(today, -1) }),
  'this week': (today) => weekOf(today, 0),
  'last week': (today) => weekOf(today, -1),
  'this month': (today) => monthAround(today, 0),
  'last month': (today) => monthAround(today, -1),
  'this year': (today) => yearAround(today, 0),
  'last year': (today) => yearAround(today, -1),
} satisfies Readonly<Record<string, (today: string) => DaySpan>>;

/** The days a word such as `today` or `last month` names, or undefined for any other word. */
export function relativeDays(word: string): ((today: string) => DaySpan) | undefined {
  const table: Readonly<Record<string, (today: string) => DaySpan>> = RELATIVE_DAYS;
  return table[word];
}

/**
 * One date as an operator value: `3dec`, `3-dec-2026`, `2026-12-03`, `dec`, `dec2026`, `2026`,
 * `today`. A day or month with no year is the most recent one. Null when it is not a date.
 */
export function parseDateValue(raw: string, today: string): DaySpan | null {
  const word = foldText(raw);
  const relative = relativeDays(word);
  if (relative !== undefined) return relative(today);
  const date = readDate([word]);
  return date === null ? null : latest(date, today);
}

/** `date:` value: one date, or `a..b` with both ends included, in either order. */
export function parseDateRange(raw: string, today: string): DaySpan | null {
  const parts = raw.split('..');
  if (parts.length === 1) return parseDateValue(raw, today);
  const [a, b] = parts.map((part) => parseDateValue(part, today));
  if (parts.length !== 2 || a == null || b == null) return null;
  return a.from <= b.to ? { from: a.from, to: b.to } : { from: b.from, to: a.to };
}

/** What a span is: one day, a whole year, a whole month, or any other run of days. */
function shapeOf({ from, to }: DaySpan): 'day' | 'year' | 'month' | 'range' {
  if (from === to) return 'day';
  if (from.slice(5) === '01-01' && to.slice(5) === '12-31' && yearOf(from) === yearOf(to)) {
    return 'year';
  }
  const wholeMonth = from.slice(8) === '01' && addDays(to, 1).slice(8) === '01';
  return wholeMonth && from.slice(0, 7) === to.slice(0, 7) ? 'month' : 'range';
}

/** "3 Dec", with the year when it is not this year: "3 Dec 2025". */
export function dayLabel(day: string, today: string): string {
  const year = yearOf(day) === yearOf(today) ? null : yearOf(day);
  return t.search.day(Number(day.slice(8, 10)), monthName(day), year);
}

/** A day, a month ("Dec"), a year ("2026"), or a range ("3 Jun – 7 Jun"). */
export function spanLabel(span: DaySpan, today: string): string {
  switch (shapeOf(span)) {
    case 'day':
      return dayLabel(span.from, today);
    case 'year':
      return String(yearOf(span.from));
    case 'month': {
      const year = yearOf(span.from) === yearOf(today) ? null : yearOf(span.from);
      return t.search.month(monthName(span.from), year);
    }
    default:
      return t.search.dayRange(dayLabel(span.from, today), dayLabel(span.to, today));
  }
}

/** A short date word, with the year added when without it the word means another day. */
function shortest(short: string, day: string, today: string): string {
  return parseDateValue(short, today)?.from === day ? short : `${short}${yearOf(day)}`;
}

/** A day as an operator value: `3dec`, or `3dec2025` when `3dec` alone would mean another year. */
export function dayToken(day: string, today: string): string {
  return shortest(`${Number(day.slice(8, 10))}${monthName(day).toLowerCase()}`, day, today);
}

/** A span as a `date:` value: `3dec`, `dec`, `dec2025`, `2026`, or `1dec..7dec`. */
export function spanToken(span: DaySpan, today: string): string {
  switch (shapeOf(span)) {
    case 'day':
      return dayToken(span.from, today);
    case 'year':
      return String(yearOf(span.from));
    case 'month':
      return shortest(monthName(span.from).toLowerCase(), span.from, today);
    default:
      return `${dayToken(span.from, today)}..${dayToken(span.to, today)}`;
  }
}

/* Amounts */

/** A decimal number typed in the search: `units / 10^scale`. Integers only, never a float. */
interface Decimal {
  units: number;
  scale: number;
}

/** An amount limit or an exact amount, on the expense total. */
export interface AmountTest {
  min: Decimal | null;
  max: Decimal | null;
  minIncluded: boolean;
  maxIncluded: boolean;
}

/** An amount by size, in minor units, with the number of decimals of its currency. */
export interface DocAmount {
  minor: number;
  exponent: number;
}

const SIGN = '[£$€¥₹₩₪₺₽₫₴₦₱฿]?';
const AMOUNT = new RegExp(`^-?${SIGN}(\\d+(?:[.,]\\d+)*)${SIGN}$`, 'u');

/**
 * An amount as typed: "." or "," as the decimal mark, the last one when there are several
 * ("1,250.00"). A currency sign and a minus are ignored. At most 3 decimals and 12 digits.
 */
export function parseAmount(text: string): Decimal | null {
  const body = AMOUNT.exec(text)?.[1];
  if (body === undefined) return null;
  const last = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  const whole = last < 0 ? body : body.slice(0, last).replace(/[.,]/g, '');
  const fraction = last < 0 ? '' : body.slice(last + 1);
  if (fraction.length > 3 || whole.replace(/^0+(?=\d)/, '').length > 12) return null;
  return { units: Number(whole + fraction), scale: fraction.length };
}

/** What each comparison limits: `>50` is a minimum without 50, `<=20` a maximum with 20. */
const COMPARISONS: Readonly<Record<string, { min: boolean; included: boolean }>> = {
  '>': { min: true, included: false },
  '>=': { min: true, included: true },
  '<': { min: false, included: false },
  '<=': { min: false, included: true },
};

/** `>50`, `<=20` (with `op`), `amount:12.50` (exactly), `amount:10..20` (both ends included). */
export function parseAmountTest(raw: string, op: string): AmountTest | null {
  const limit = COMPARISONS[op];
  const parts = limit === undefined ? raw.split('..') : [raw];
  const [a, b = a] = parts.map(parseAmount);
  if (parts.length > 2 || a == null || b == null) return null;
  if (limit === undefined) return { min: a, max: b, minIncluded: true, maxIncluded: true };
  const included = limit.included;
  return limit.min
    ? { min: a, max: null, minIncluded: included, maxIncluded: false }
    : { min: null, max: a, minIncluded: false, maxIncluded: included };
}

/** Sign of `minor / 10^exponent - value`, exact for every allowed amount. */
function compare(a: DocAmount, value: Decimal): number {
  const scale = BigInt(Math.max(a.exponent, value.scale));
  const left = BigInt(a.minor) * 10n ** (scale - BigInt(a.exponent));
  const right = BigInt(value.units) * 10n ** (scale - BigInt(value.scale));
  return left === right ? 0 : left > right ? 1 : -1;
}

/** True when the amount meets the test. */
export function inRange(a: DocAmount, test: AmountTest): boolean {
  const low = test.min === null ? 1 : compare(a, test.min);
  const high = test.max === null ? -1 : compare(a, test.max);
  return (
    (low > 0 || (low === 0 && test.minIncluded)) && (high < 0 || (high === 0 && test.maxIncluded))
  );
}

/** Digits of an amount with thousands marks: "1,250.5". */
function digits(value: Decimal): string {
  const text = String(value.units).padStart(value.scale + 1, '0');
  const whole = value.scale === 0 ? text : text.slice(0, -value.scale);
  const fraction = value.scale === 0 ? '' : `.${text.slice(-value.scale)}`;
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + fraction;
}

/** "€50", "€12.50", in the group currency. */
export function amountLabel(value: Decimal, currency: string): string {
  return `${currencyPrefix(currency)}${digits(value)}`;
}

/** An amount as an operator value: `50`, `12.5`. */
export function amountToken(value: Decimal): string {
  return digits(value).replace(/,/g, '');
}

/** The words of each kind of amount test, for a chip or a sentence. */
type AmountWords = Pick<typeof t.search.chips, 'over' | 'atLeast' | 'under' | 'atMost'> & {
  exact: (amount: string) => string;
};

/** An amount test in words: "Over €50", "€12.50", "€10–€20". */
export function amountTestLabel(test: AmountTest, currency: string, words: AmountWords): string {
  const { min, max } = test;
  const money = (value: Decimal) => amountLabel(value, currency);
  if (min !== null && max !== null) {
    const range =
      money(min) === money(max) ? money(min) : t.search.amountRange(money(min), money(max));
    return words.exact(range);
  }
  if (min !== null) return (test.minIncluded ? words.atLeast : words.over)(money(min));
  const limit = money(max ?? { units: 0, scale: 0 });
  return (test.maxIncluded ? words.atMost : words.under)(limit);
}
