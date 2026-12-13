import { t } from '../../../i18n';
import { currencyPrefix } from '../../currency/format';
import type { Decimal } from '../search/parse';
import type { AmountTest, DaySpan } from './values';
import { addDays, parseDateValue } from './values';

/**
 * How the search shows dates and amounts on chips and the suggestion card, and how it writes them
 * back as operator values.
 */

const yearOf = (day: string) => Number(day.slice(0, 4));
const monthOf = (day: string) => Number(day.slice(5, 7));
const dateOf = (day: string) => Number(day.slice(8, 10));
const monthName = (day: string) => t.search.months[monthOf(day) - 1] ?? '';
const firstOfMonth = (day: string) => day.slice(8) === '01';
const lastOfMonth = (day: string) => addDays(day, 1).slice(8) === '01';

/** "3 Dec", with the year when it is not this year: "3 Dec 2025". */
export function dayLabel(day: string, today: string): string {
  const year = yearOf(day) === yearOf(today) ? null : yearOf(day);
  return t.search.day(dateOf(day), monthName(day), year);
}

/** A day, a month ("Dec"), a year ("2026"), or a range ("3 Jun – 7 Jun"). */
export function spanLabel(span: DaySpan, today: string): string {
  const { from, to } = span;
  if (from === to) return dayLabel(from, today);
  if (from.slice(5) === '01-01' && to.slice(5) === '12-31' && yearOf(from) === yearOf(to)) {
    return String(yearOf(from));
  }
  if (firstOfMonth(from) && lastOfMonth(to) && from.slice(0, 7) === to.slice(0, 7)) {
    return t.search.month(monthName(from), yearOf(from) === yearOf(today) ? null : yearOf(from));
  }
  return t.search.dayRange(dayLabel(from, today), dayLabel(to, today));
}

/** Digits of a typed amount, as typed but with thousands marks: "1,250.5". */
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

/** The chip of an amount test: "Over €50", "€12.50", "€10–€20". */
export function amountTestLabel(test: AmountTest, currency: string): string {
  const { min, max } = test;
  const c = t.search.chips;
  if (min !== null && max !== null) {
    const a = amountLabel(min, currency);
    const b = amountLabel(max, currency);
    return a === b ? a : t.search.amountRange(a, b);
  }
  if (min !== null) return (test.minIncluded ? c.atLeast : c.over)(amountLabel(min, currency));
  return (test.maxIncluded ? c.atMost : c.under)(
    amountLabel(max ?? { units: 0, scale: 0 }, currency),
  );
}

/** A day as an operator value: `3dec`, or `3dec2025` when `3dec` alone would mean another year. */
export function dayToken(day: string, today: string): string {
  const short = `${dateOf(day)}${monthName(day).toLowerCase()}`;
  return parseDateValue(short, today)?.from === day ? short : `${short}${yearOf(day)}`;
}

/** A span as a `date:` value: `3dec`, `dec`, `dec2025`, `2026`, or `1dec..7dec`. */
export function spanToken(span: DaySpan, today: string): string {
  const { from, to } = span;
  if (from === to) return dayToken(from, today);
  if (from.slice(5) === '01-01' && to.slice(5) === '12-31' && yearOf(from) === yearOf(to)) {
    return String(yearOf(from));
  }
  if (firstOfMonth(from) && lastOfMonth(to) && from.slice(0, 7) === to.slice(0, 7)) {
    const short = monthName(from).toLowerCase();
    const latest = parseDateValue(short, today);
    return latest?.from === from ? short : `${short}${yearOf(from)}`;
  }
  return `${dayToken(from, today)}..${dayToken(to, today)}`;
}

/** An amount as an operator value: `50`, `12.5`. */
export function amountToken(value: Decimal): string {
  return digits(value).replace(/,/g, '');
}
