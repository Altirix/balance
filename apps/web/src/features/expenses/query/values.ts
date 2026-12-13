import { foldText, parseAmount, type Decimal } from '../search/parse';
import { ENGLISH_SEARCH_WORDS, SEARCH_RULES } from '../search/words';

/** Days from `from` to `to`, both `YYYY-MM-DD` and both included. */
export interface DaySpan {
  from: string;
  to: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** `iso` moved by `days`. */
export function addDays(day: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return iso(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

function monthOf(word: string): number | null {
  const months = ENGLISH_SEARCH_WORDS.months;
  if (word.length < ENGLISH_SEARCH_WORDS.monthPrefixMin) return null;
  const i = months.findIndex((name) => name.startsWith(word));
  return i < 0 ? null : i + 1;
}

function yearOk(y: number): boolean {
  return y >= SEARCH_RULES.minYear && y <= SEARCH_RULES.maxYear;
}

/** A day and month with no year: the most recent such day that is not after `today`. */
function latestDay(d: number, m: number, today: string): DaySpan | null {
  let y = Number(today.slice(0, 4));
  if (d > daysIn(y, m) || iso(y, m, d) > today) y -= 1;
  // 29 February: go back to the last year that has it.
  while (d > daysIn(y, m) && y > SEARCH_RULES.minYear) y -= 1;
  if (d > daysIn(y, m)) return null;
  const day = iso(y, m, d);
  return { from: day, to: day };
}

function dayIn(d: number, m: number, y: number): DaySpan | null {
  if (!yearOk(y) || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  const day = iso(y, m, d);
  return { from: day, to: day };
}

function monthSpan(y: number, m: number): DaySpan {
  return { from: iso(y, m, 1), to: iso(y, m, daysIn(y, m)) };
}

/** A month with no year: the most recent one that has started by `today`. */
function latestMonth(m: number, today: string): DaySpan {
  const y = Number(today.slice(0, 4));
  return iso(y, m, 1) <= today ? monthSpan(y, m) : monthSpan(y - 1, m);
}

/**
 * One date as an operator value: `3dec`, `3-dec-2026`, `3dec2026`, `2026-12-03`, `dec`,
 * `dec2026`, `2026`, `today`, `yesterday`. A day or month with no year is the most recent one.
 * Null when it is not a date.
 */
export function parseDateValue(raw: string, today: string): DaySpan | null {
  const v = foldText(raw).replace(/-/g, '');
  if (v === ENGLISH_SEARCH_WORDS.today) return { from: today, to: today };
  if (v === ENGLISH_SEARCH_WORDS.yesterday) {
    const day = addDays(today, -1);
    return { from: day, to: day };
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(foldText(raw));
  if (m !== null) return dayIn(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})$/.exec(v);
  if (m !== null) {
    const y = Number(m[1]);
    return yearOk(y) ? { from: iso(y, 1, 1), to: iso(y, 12, 31) } : null;
  }
  return namedDate(v, today);
}

/** `3dec`, `3dec2026`, `dec`, `dec2026`: a date that names its month. */
function namedDate(v: string, today: string): DaySpan | null {
  let m = /^(\d{1,2})([a-z]+)(\d{4})?$/.exec(v);
  if (m !== null) {
    const month = monthOf(m[2] as string);
    if (month === null) return null;
    const d = Number(m[1]);
    return m[3] === undefined ? latestDay(d, month, today) : dayIn(d, month, Number(m[3]));
  }
  m = /^([a-z]+)(\d{4})?$/.exec(v);
  const month = m === null ? null : monthOf(m[1] as string);
  if (m === null || month === null) return null;
  if (m[2] === undefined) return latestMonth(month, today);
  const y = Number(m[2]);
  return yearOk(y) ? monthSpan(y, month) : null;
}

/** `date:` value: one date, or `a..b` with both ends included. */
export function parseDateRange(raw: string, today: string): DaySpan | null {
  const parts = raw.split('..');
  if (parts.length === 1) return parseDateValue(raw, today);
  if (parts.length !== 2) return null;
  const a = parseDateValue(parts[0] ?? '', today);
  const b = parseDateValue(parts[1] ?? '', today);
  if (a === null || b === null) return null;
  return a.from <= b.to ? { from: a.from, to: b.to } : { from: b.from, to: a.to };
}

/** An amount limit or an exact amount, on the expense total. Both ends included unless said. */
export interface AmountTest {
  min: Decimal | null;
  max: Decimal | null;
  minIncluded: boolean;
  maxIncluded: boolean;
}

function amountOf(raw: string): Decimal | null {
  const a = parseAmount(raw);
  return a === null ? null : a.value;
}

/** `>50`, `<=20`: the comparison and its amount. */
export function parseComparison(op: string, raw: string): AmountTest | null {
  const value = amountOf(raw);
  if (value === null) return null;
  if (op === '>' || op === '>=')
    return { min: value, max: null, minIncluded: op === '>=', maxIncluded: false };
  return { min: null, max: value, minIncluded: false, maxIncluded: op === '<=' };
}

/** `amount:12.50` (exactly), `amount:10..20` (both ends included). */
export function parseAmountValue(raw: string): AmountTest | null {
  const parts = raw.split('..');
  if (parts.length === 1) {
    const v = amountOf(raw);
    return v === null ? null : { min: v, max: v, minIncluded: true, maxIncluded: true };
  }
  if (parts.length !== 2) return null;
  const a = amountOf(parts[0] ?? '');
  const b = amountOf(parts[1] ?? '');
  if (a === null || b === null) return null;
  return { min: a, max: b, minIncluded: true, maxIncluded: true };
}
