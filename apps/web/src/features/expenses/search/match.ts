import type { Decimal, DateTest, RangeTest, SearchTerm } from './parse';

/** An amount by size, in minor units, with the number of decimals of its currency. */
export interface DocAmount {
  minor: number;
  exponent: number;
}

/** What the search looks at in one expense. Built once for each version of the list. */
export interface SearchDoc {
  /** Folded words of the expense, one field per line, so a term never spans two fields. */
  text: string;
  /** The expense date, `YYYY-MM-DD`. */
  date: string;
  /** The total in its currency and in the group currency. Amount limits look at these only. */
  totals: readonly DocAmount[];
  /** The totals and every receipt line, payer amount, and share. An exact amount looks at these. */
  amounts: readonly DocAmount[];
}

/** Sign of `minor / 10^exponent - value`, exact for every allowed amount. */
function compare(a: DocAmount, value: Decimal): number {
  const scale = Math.max(a.exponent, value.scale);
  const left = a.minor * 10 ** (scale - a.exponent);
  const right = value.units * 10 ** (scale - value.scale);
  if (Number.isSafeInteger(left) && Number.isSafeInteger(right)) return left - right;
  const l = BigInt(a.minor) * 10n ** BigInt(scale - a.exponent);
  const r = BigInt(value.units) * 10n ** BigInt(scale - value.scale);
  return l === r ? 0 : l > r ? 1 : -1;
}

function amountMatches(a: DocAmount, value: Decimal, whole: boolean): boolean {
  if (!whole) return compare(a, value) === 0;
  // "12" finds 12.00 up to 12.99.
  return compare(a, value) >= 0 && compare(a, { units: value.units + 1, scale: 0 }) < 0;
}

function inRange(a: DocAmount, r: RangeTest): boolean {
  if (r.min !== null) {
    const c = compare(a, r.min);
    if (c < 0 || (c === 0 && !r.minIncluded)) return false;
  }
  if (r.max !== null) {
    const c = compare(a, r.max);
    if (c > 0 || (c === 0 && !r.maxIncluded)) return false;
  }
  return true;
}

function dateMatches(date: string, test: DateTest): boolean {
  if ('from' in test) return date >= test.from && date <= test.to;
  if (Number(date.slice(5, 7)) !== test.month) return false;
  return test.day === null || Number(date.slice(8, 10)) === test.day;
}

/** True when one term finds the expense: as text, or as an amount, a limit, or a date. */
export function termMatches(doc: SearchDoc, term: SearchTerm): boolean {
  if (term.text !== '' && doc.text.includes(term.text)) return true;
  if (term.date !== undefined && dateMatches(doc.date, term.date)) return true;
  const { amount, range } = term;
  if (
    amount !== undefined &&
    doc.amounts.some((a) => amountMatches(a, amount.value, amount.whole))
  ) {
    return true;
  }
  return range !== undefined && doc.totals.some((a) => inRange(a, range));
}

/** True when every term finds the expense. No terms finds every expense. */
export function docMatches(doc: SearchDoc, terms: readonly SearchTerm[]): boolean {
  return terms.every((term) => termMatches(doc, term));
}
