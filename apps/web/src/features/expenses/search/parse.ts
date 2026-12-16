import { ENGLISH_SEARCH_WORDS, SEARCH_RULES, type SearchWords } from './words';

/** A decimal number typed in the search: `units / 10^scale`. Integers only, never a float. */
export interface Decimal {
  units: number;
  scale: number;
}

/**
 * An amount: "12.50" finds exactly 12.50; a whole number ("12") finds 12.00 to 12.99.
 * Compared with the size of an amount, so a refund of 12.50 is found too.
 */
interface AmountTest {
  value: Decimal;
  whole: boolean;
}

/** An amount limit: ">50", "<20", "10-20", "over 50". A missing end is open. Totals only. */
export interface RangeTest {
  min: Decimal | null;
  max: Decimal | null;
  minIncluded: boolean;
  maxIncluded: boolean;
}

/** A date test: from and to (`YYYY-MM-DD`, both included), or a month and day in any year. */
export type DateTest = { from: string; to: string } | { month: number; day: number | null };

/**
 * One search term. It finds an expense when `text` is in the expense's words, or when the term
 * reads as an amount, an amount limit, or a date that the expense meets. So a word that looks
 * like a date or a number never hides an expense whose name holds it.
 */
export interface SearchTerm {
  /** Folded text (lower case, no accents) to find as it is. */
  text: string;
  amount?: AmountTest;
  range?: RangeTest;
  date?: DateTest;
}

/** Lower case with accents removed, so "Café" and "cafe" are the same. */
export function foldText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

interface Token {
  text: string;
  /** Typed in quotes: found as text only. */
  quoted: boolean;
}

/** Split on spaces. Text in double quotes stays one token. */
function tokenize(folded: string): Token[] {
  const tokens: Token[] = [];
  const re = /"([^"]*)"?|(\S+)/g;
  for (const m of folded.replace(/[“”„]/g, '"').matchAll(re)) {
    const quoted = m[1];
    if (quoted !== undefined) {
      const text = quoted.trim().replace(/\s+/g, ' ');
      if (text !== '') tokens.push({ text, quoted: true });
    } else if (m[2] !== undefined) {
      tokens.push({ text: m[2], quoted: false });
    }
  }
  return tokens;
}

const SIGNS = `[${SEARCH_RULES.currencySigns}]`;
const AMOUNT_RE = new RegExp(`^-?(?:${SIGNS})?(\\d+(?:[.,]\\d+)*)(?:${SIGNS})?$`, 'u');

/**
 * A plain amount: digits with "." or "," as the decimal mark, as in the amount field. With several
 * marks the last one is the decimal mark and the others group digits ("1,250.00"). A currency sign
 * before or after is allowed and ignored. A minus before it is ignored: amounts are compared by size.
 */
export function parseAmount(text: string): { value: Decimal; whole: boolean } | null {
  const m = AMOUNT_RE.exec(text);
  const body = m?.[1];
  if (body === undefined) return null;
  const last = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  const whole = last < 0 ? body : body.slice(0, last).replace(/[.,]/g, '');
  const fraction = last < 0 ? '' : body.slice(last + 1);
  if (fraction.length > SEARCH_RULES.maxDecimals) return null;
  if (whole.replace(/^0+(?=\d)/, '').length > SEARCH_RULES.maxWholeDigits) return null;
  return {
    value: { units: Number(whole + fraction), scale: fraction.length },
    whole: fraction === '',
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isoDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function parseIso(iso: string): { y: number; m: number; d: number } {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return { y, m, d };
}

function addDays(iso: string, days: number): string {
  const { y, m, d } = parseIso(iso);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return isoDate(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

function monthRange(y: number, m: number): DateTest {
  return { from: isoDate(y, m, 1), to: isoDate(y, m, daysInMonth(y, m)) };
}

function yearOf(text: string): number | null {
  if (!/^\d{4}$/.test(text)) return null;
  const y = Number(text);
  return y >= SEARCH_RULES.minYear && y <= SEARCH_RULES.maxYear ? y : null;
}

/** "12", "3rd": a day of the month, 1 to 31. */
function dayOf(text: string): number | null {
  const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(text);
  if (m === null) return null;
  const d = Number(m[1]);
  return d >= 1 && d <= 31 ? d : null;
}

/** A month name, or its first letters (at least `monthPrefixMin`): 1 to 12. */
function monthOf(text: string, words: SearchWords): number | null {
  if (text.length < words.monthPrefixMin && !words.months.includes(text)) return null;
  const i = words.months.findIndex((name) => name.startsWith(text));
  return i < 0 ? null : i + 1;
}

/** A day and month, with or without a year. Null when the day does not exist. */
function dayDate(day: number, month: number, year: number | null): DateTest | null {
  if (month < 1 || month > 12) return null;
  // Without a year, 29 February is a day that exists.
  if (day > daysInMonth(year ?? 2000, month)) return null;
  if (year === null) return { month, day };
  const iso = isoDate(year, month, day);
  return { from: iso, to: iso };
}

/** "today", "this week", "last month": a range around `today`. Weeks start on Monday. */
function relativeDate(
  first: string,
  second: string | undefined,
  today: string,
  words: SearchWords,
): { date: DateTest; used: number } | null {
  if (first === words.today) return { date: { from: today, to: today }, used: 1 };
  if (first === words.yesterday) {
    const day = addDays(today, -1);
    return { date: { from: day, to: day }, used: 1 };
  }
  const step = first === words.current ? 0 : first === words.previous ? -1 : null;
  if (step === null || second === undefined) return null;
  const { y, m } = parseIso(today);
  if (second === words.week) {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const back = (weekday - SEARCH_RULES.weekStartsOn + 7) % 7;
    const start = addDays(today, back * -1 + step * 7);
    return { date: { from: start, to: addDays(start, 6) }, used: 2 };
  }
  if (second === words.month) {
    const at = new Date(Date.UTC(y, m - 1 + step, 1));
    return { date: monthRange(at.getUTCFullYear(), at.getUTCMonth() + 1), used: 2 };
  }
  if (second === words.year) {
    const year = y + step;
    return { date: { from: isoDate(year, 1, 1), to: isoDate(year, 12, 31) }, used: 2 };
  }
  return null;
}

/** Dates written in one word: "2026-03-12", "2026-03", "12/03", "12/03/2026", "12/03/26", "03/2026". */
function oneWordDate(text: string): DateTest | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m !== null) return dayDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})-(\d{1,2})$/.exec(text);
  if (m !== null) {
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? monthRange(Number(m[1]), month) : null;
  }
  m = /^(\d{1,2})\/(\d{4})$/.exec(text);
  if (m !== null) {
    const month = Number(m[1]);
    return month >= 1 && month <= 12 ? monthRange(Number(m[2]), month) : null;
  }
  m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text);
  if (m !== null) {
    const year = m[3] === undefined ? null : m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return dayDate(Number(m[1]), Number(m[2]), year);
  }
  return null;
}

/** ">50", "<=20", "10-20". */
function oneWordRange(text: string): RangeTest | null {
  const cmp = /^(>=|<=|>|<)(.+)$/.exec(text);
  if (cmp !== null) {
    const a = parseAmount(cmp[2] ?? '');
    if (a === null) return null;
    const op = cmp[1];
    return op === '>' || op === '>='
      ? { min: a.value, max: null, minIncluded: op === '>=', maxIncluded: false }
      : { min: null, max: a.value, minIncluded: false, maxIncluded: op === '<=' };
  }
  const span = /^([^-]+)-([^-]+)$/.exec(text);
  if (span === null) return null;
  const a = parseAmount(span[1] ?? '');
  const b = parseAmount(span[2] ?? '');
  if (a === null || b === null) return null;
  const [min, max] = compareDecimal(a.value, b.value) <= 0 ? [a, b] : [b, a];
  return { min: min.value, max: max.value, minIncluded: true, maxIncluded: true };
}

/** Sign of `a - b`. */
function compareDecimal(a: Decimal, b: Decimal): number {
  const scale = Math.max(a.scale, b.scale);
  return a.units * 10 ** (scale - a.scale) - b.units * 10 ** (scale - b.scale);
}

/** One word that is not part of a longer date or limit. */
function singleTerm(text: string): SearchTerm {
  const date = oneWordDate(text);
  if (date !== null) return { text, date };
  const range = oneWordRange(text);
  if (range !== null) return { text, range };
  const amount = parseAmount(text);
  if (amount === null) return { text };
  const year = amount.whole ? yearOf(text) : null;
  return year === null
    ? { text, amount }
    : { text, amount, date: { from: isoDate(year, 1, 1), to: isoDate(year, 12, 31) } };
}

type DaySpan = { from: string; to: string };

/** The days a date term covers in `year`. Null when the day does not exist in that year. */
function spanIn(test: DateTest, year: number): DaySpan | null {
  if ('from' in test) return test;
  if (test.day === null) return monthRange(year, test.month) as DaySpan;
  return dayDate(test.day, test.month, year) as DaySpan | null;
}

/** A date with no year, on its most recent year that does not start after `today`. */
function latestSpan(test: DateTest, today: string): DaySpan | null {
  if ('from' in test) return test;
  const year = parseIso(today).y;
  const span = spanIn(test, year);
  return span !== null && span.from <= today ? span : spanIn(test, year - 1);
}

/** The days of `a` up to the end of `b`, or null when `a` would start after `b` ends. */
function spanTo(a: DaySpan | null, b: DaySpan | null): DaySpan | null {
  return a === null || b === null || a.from > b.to ? null : { from: a.from, to: b.to };
}

/** `test` in `year`, or in the year before when that would start after `limit`. */
function spanNotAfter(test: DateTest, year: number, limit: string): DaySpan | null {
  const span = spanIn(test, year);
  return span !== null && span.from <= limit ? span : spanIn(test, year - 1);
}

/** `test` in `year`, or in the year after when that would end before `limit`. */
function spanNotBefore(test: DateTest, year: number, limit: string): DaySpan | null {
  const span = spanIn(test, year);
  return span !== null && span.to >= limit ? span : spanIn(test, year + 1);
}

/**
 * The days from `a` to `b`, both included. A side with no year takes the year of the other, or
 * the current year when neither has one. When the start then falls after the end, the range
 * runs over a new year ("20 dec to 5 jan"). Null when a day does not exist or the end comes first.
 */
function joinSpans(a: DateTest, b: DateTest, today: string): DaySpan | null {
  if ('from' in b) return spanTo(spanNotAfter(a, parseIso(b.to).y, b.to), b);
  if ('from' in a) return spanTo(a, spanNotBefore(b, parseIso(a.from).y, a.from));
  const end = spanIn(b, parseIso(today).y);
  return end === null ? null : spanTo(spanNotAfter(a, parseIso(today).y, end.to), end);
}

/** An open range from a word before one date: "since 3 dec", "before 3 dec". */
function openSpan(word: string, date: DateTest, today: string, words: SearchWords): DaySpan | null {
  const span = latestSpan(date, today);
  if (span === null) return null;
  const { firstDay, lastDay } = SEARCH_RULES;
  if (words.since.includes(word)) return { from: span.from, to: lastDay };
  if (words.after.includes(word)) return { from: addDays(span.to, 1), to: lastDay };
  if (words.until.includes(word)) return { from: firstDay, to: span.to };
  if (words.before.includes(word)) return { from: firstDay, to: addDays(span.from, -1) };
  return null;
}

/** Terms already read, and the words typed in quotes, which never join a range. */
interface RangeInput {
  terms: readonly SearchTerm[];
  quoted: ReadonlySet<SearchTerm>;
  today: string;
  words: SearchWords;
}

/** A plain word typed alone, from `list`: not a date, amount or limit, and not in quotes. */
function isWord(input: RangeInput, at: number, list: readonly string[]): boolean {
  const t = input.terms[at];
  return (
    t !== undefined &&
    !input.quoted.has(t) &&
    t.date === undefined &&
    t.amount === undefined &&
    t.range === undefined &&
    list.includes(t.text)
  );
}

function dateAt(input: RangeInput, at: number): DateTest | null {
  return input.terms[at]?.date ?? null;
}

/** The range that starts at term `at`, and how many terms it takes. Null when none starts there. */
function rangeAt(input: RangeInput, at: number): { date: DaySpan; used: number } | null {
  const { words, today } = input;
  // "between 1 dec and 7 dec"
  const first = dateAt(input, at + 1);
  const last = dateAt(input, at + 3);
  if (isWord(input, at, [words.between]) && isWord(input, at + 2, [words.and])) {
    const span = first !== null && last !== null ? joinSpans(first, last, today) : null;
    if (span !== null) return { date: span, used: 4 };
  }
  // "1 dec to 7 dec", and "from 1 dec to 7 dec"
  const lead = isWord(input, at, words.since) && first !== null ? 1 : 0;
  const start = dateAt(input, at + lead);
  const end = isWord(input, at + lead + 1, words.through) ? dateAt(input, at + lead + 2) : null;
  const span = start !== null && end !== null ? joinSpans(start, end, today) : null;
  if (span !== null) return { date: span, used: lead + 3 };
  // "since 3 dec", "after 3 dec", "until 3 dec", "before 3 dec"
  const word = input.terms[at];
  if (word === undefined || first === null || input.quoted.has(word)) return null;
  const open = openSpan(word.text, first, today, words);
  return open === null ? null : { date: open, used: 2 };
}

/**
 * Joins date terms into ranges: "1 dec to 7 dec", "between 1 dec and 7 dec", "since 3 dec",
 * "after 3 dec", "until 3 dec", "before 3 dec", "from 1 dec to 7 dec". A word in quotes never
 * joins. A word that does not join stays a word, so "to" still finds "Trip to Porto".
 */
function joinDateRanges(input: RangeInput): SearchTerm[] {
  const out: SearchTerm[] = [];
  let i = 0;
  while (i < input.terms.length) {
    const range = rangeAt(input, i);
    if (range === null) {
      out.push(input.terms[i] as SearchTerm);
      i += 1;
      continue;
    }
    const text = input.terms
      .slice(i, i + range.used)
      .map((t) => t.text)
      .join(' ');
    out.push({ text, date: range.date });
    i += range.used;
  }
  return out;
}

/** The words at one place in the query: this one, the two after it, and a join of `n` words. */
interface At {
  word: string;
  next: string | undefined;
  third: string | undefined;
  joined: (n: number) => string;
}

/** A term read from one or more words, and how many words it used. */
interface Read {
  term: SearchTerm;
  used: number;
}

/** "today", "last week", ... */
function relativeTerm(at: At, today: string, words: SearchWords): Read | null {
  const relative = relativeDate(at.word, at.next, today, words);
  if (relative === null) return null;
  return { term: { text: at.joined(relative.used), date: relative.date }, used: relative.used };
}

/** "over 50", "under 20", and "> 50" with a space read like ">50" and "<20". */
function limitTerm(at: At, words: SearchWords): Read | null {
  let op: string | null = null;
  if (words.above.includes(at.word)) op = '>';
  else if (words.below.includes(at.word)) op = '<';
  else if (/^[<>]=?$/.test(at.word)) op = at.word;
  if (op === null || at.next === undefined) return null;
  const limit = oneWordRange(op + at.next);
  return limit === null ? null : { term: { text: at.joined(2), range: limit }, used: 2 };
}

/** The date of a month and the words after it: "march 12 2026", "mar 2026", "march 12". */
function monthDate(month: number, at: At): { date: DateTest | null; used: number } {
  const day = at.next === undefined ? null : dayOf(at.next);
  if (day !== null && at.third !== undefined) {
    const year = yearOf(at.third);
    if (year !== null) return { date: dayDate(day, month, year), used: 3 };
  }
  const yearNext = at.next === undefined ? null : yearOf(at.next);
  if (yearNext !== null) return { date: monthRange(yearNext, month), used: 2 };
  if (day !== null) return { date: dayDate(day, month, null), used: 2 };
  return { date: null, used: 1 };
}

/** A month first: with a day and year after it, or just the month ("march"). */
function monthFirstTerm(at: At, words: SearchWords): Read | null {
  const month = monthOf(at.word, words);
  if (month === null) return null;
  const read = monthDate(month, at);
  // A date that does not exist reads as the month alone.
  if (read.date === null)
    return { term: { text: at.joined(1), date: { month, day: null } }, used: 1 };
  const { date, used } = read;
  return { term: { text: at.joined(used), date }, used };
}

/** A day first: "12 march", "12 march 2026". */
function dayFirstTerm(at: At, words: SearchWords): Read | null {
  const day = dayOf(at.word);
  const month = day !== null && at.next !== undefined ? monthOf(at.next, words) : null;
  if (day === null || month === null) return null;
  const year = at.third === undefined ? null : yearOf(at.third);
  const withYear = year === null ? null : dayDate(day, month, year);
  const date = withYear ?? dayDate(day, month, null);
  if (date === null) return null;
  const used = withYear === null ? 2 : 3;
  return { term: { text: at.joined(used), date }, used };
}

/** The words at `i` as one term: a date, a limit, or one word. */
function readTerm(tokens: readonly Token[], i: number, today: string, words: SearchWords): Read {
  const word = (tokens[i] as Token).text;
  const plain = (k: number) => (tokens[k]?.quoted === false ? tokens[k]?.text : undefined);
  const at: At = {
    word,
    next: plain(i + 1),
    third: plain(i + 2),
    joined: (n) =>
      tokens
        .slice(i, i + n)
        .map((t) => t.text)
        .join(' '),
  };
  return (
    relativeTerm(at, today, words) ??
    limitTerm(at, words) ??
    monthFirstTerm(at, words) ??
    dayFirstTerm(at, words) ?? { term: singleTerm(word), used: 1 }
  );
}

/**
 * Read what was typed into search terms. Every term must find the expense (AND). Words next to
 * each other are read together when they make one date or limit: "12 march 2026", "mar 2026",
 * "last week", "over 50". Dates then join into ranges: "1 dec to 7 dec", "since 3 dec". `today`
 * is the group's calendar day (`YYYY-MM-DD`).
 */
export function parseQuery(
  raw: string,
  today: string,
  words: SearchWords = ENGLISH_SEARCH_WORDS,
): SearchTerm[] {
  const tokens = tokenize(foldText(raw));
  const terms: SearchTerm[] = [];
  // Words typed in quotes are text only: they never join a date range.
  const quoted = new Set<SearchTerm>();
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i] as Token;
    if (tok.quoted) {
      const term = { text: tok.text };
      quoted.add(term);
      terms.push(term);
      i += 1;
      continue;
    }
    const read = readTerm(tokens, i, today, words);
    terms.push(read.term);
    i += read.used;
  }
  return joinDateRanges({ terms, quoted, today, words });
}
