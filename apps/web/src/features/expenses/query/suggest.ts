import { foldText } from '@balance/core';
import { t } from '../../../i18n';
import { shiftDay } from '../../../group/format';
import { findCategory, findMember, type QueryContext } from './keys';
import { lex, readWord, type Lexeme } from './parse';
import {
  FIRST_DAY,
  LAST_DAY,
  relativeDays,
  amountLabel,
  amountToken,
  dayLabel,
  dayToken,
  latest,
  parseAmount,
  readDate,
  spanIn,
  spanLabel,
  spanToken,
  type DateRead,
  type DaySpan,
} from './values';

/**
 * The "Filter instead?" card (option B, project file balance-design/build/search-syntax.md).
 * Natural phrases never filter; the first one that reads as a filter is offered as the operator
 * it looks like: "since 1999" as `after:31dec1998`, "over 30" as `>30`, "tiago" as `paid:tiago`.
 */
export interface QuerySuggestion {
  /** What the card says after "Filter instead?": "Date since 1 Jan 1999". */
  label: string;
  /** The operator it writes: `after:31dec1998`. */
  operator: string;
  /** The whole query with the phrase replaced: `after:31dec1998 cafe`. */
  query: string;
}

interface Offer {
  label: string;
  operator: string;
  /** How many words of the phrase it replaces. */
  used: number;
}

/** Words that join dates into a range ("1 dec to 7 dec"), or open one ("since 3 dec"). */
const THROUGH = ['to', 'until', 'till', '-'];
const OPEN_RANGES: Readonly<Record<string, (span: DaySpan) => DaySpan>> = {
  since: (span) => ({ from: span.from, to: LAST_DAY }),
  from: (span) => ({ from: span.from, to: LAST_DAY }),
  after: (span) => ({ from: shiftDay(span.to, 1), to: LAST_DAY }),
  until: (span) => ({ from: FIRST_DAY, to: span.to }),
  till: (span) => ({ from: FIRST_DAY, to: span.to }),
  before: (span) => ({ from: FIRST_DAY, to: shiftDay(span.from, -1) }),
};

/** Words before an amount that make a limit: "over 50", "under 20". */
const LIMITS: Readonly<Record<string, '>' | '<'>> = {
  over: '>',
  above: '>',
  under: '<',
  below: '<',
};

interface Dated {
  date: DateRead;
  used: number;
}

/** A date of one to three words from `at`, longest first: "last week", "12 march 2026", "dec". */
function dateAt(words: readonly string[], at: number, today: string): Dated | null {
  for (let used = 3; used >= 1; used -= 1) {
    const slice = words.slice(at, at + used);
    if (slice.length < used) continue;
    const relative = relativeDays(slice.join(' '));
    const date = relative === undefined ? readDate(slice) : relative(today);
    if (date !== null) return { date, used };
  }
  return null;
}

/**
 * The days from `a` to `b`, both included. A side with no year takes the year of the other, or
 * this year when neither has one, and a range may run over a new year ("20 dec to 5 jan").
 * Null when a day does not exist or the end comes first.
 */
function joinDates(a: DateRead, b: DateRead, today: string): DaySpan | null {
  let end: DaySpan | null;
  let start: DaySpan | null;
  if ('from' in a && !('from' in b)) {
    start = a;
    const y = Number(a.from.slice(0, 4));
    end = spanIn(b, y);
    if (end === null || end.to < a.from) end = spanIn(b, y + 1);
  } else {
    end = spanIn(b, Number(('from' in b ? b.to : today).slice(0, 4)));
    const y = Number((end?.to ?? today).slice(0, 4));
    start = spanIn(a, y);
    if (start === null || (end !== null && start.from > end.to)) start = spanIn(a, y - 1);
  }
  if (start === null || end === null || start.from > end.to) return null;
  return { from: start.from, to: end.to };
}

interface Days {
  span: DaySpan;
  used: number;
}

/** `start` (from word `at`), a joining word, and an end date: their days and how many words. */
function rangeFrom(
  words: readonly string[],
  at: number,
  start: Dated,
  joiners: readonly string[],
  today: string,
): Days | null {
  const join = at + start.used;
  const end = joiners.includes(words[join] ?? '') ? dateAt(words, join + 1, today) : null;
  const span = end === null ? null : joinDates(start.date, end.date, today);
  return span === null || end === null ? null : { span, used: start.used + 1 + end.used };
}

/** The days of the date phrase that starts at word `at`: "between A and B", "from A to B", "since A", "A to B", or A. */
function daysAt(words: readonly string[], at: number, today: string): Days | null {
  const word = words[at] ?? '';
  const next = dateAt(words, at + 1, today);
  if (next !== null && (word === 'between' || word === 'since' || word === 'from')) {
    const range = rangeFrom(words, at + 1, next, word === 'between' ? ['and'] : THROUGH, today);
    if (range !== null) return { span: range.span, used: 1 + range.used };
  }
  const open = OPEN_RANGES[word];
  const openSpan = next === null || open === undefined ? null : latest(next.date, today);
  if (open !== undefined && next !== null && openSpan !== null) {
    return { span: open(openSpan), used: 1 + next.used };
  }
  const here = dateAt(words, at, today);
  if (here === null) return null;
  const range = rangeFrom(words, at, here, THROUGH, today);
  const span = latest(here.date, today);
  return range ?? (span === null ? null : { span, used: here.used });
}

function dateOffer(span: DaySpan, used: number, ctx: QueryContext): Offer {
  const s = t.search.suggest;
  if (span.to === LAST_DAY) {
    const label = s.dateSince(dayLabel(span.from, ctx.today));
    return { label, operator: `after:${dayToken(shiftDay(span.from, -1), ctx.today)}`, used };
  }
  if (span.from === FIRST_DAY) {
    const label = s.dateUntil(dayLabel(span.to, ctx.today));
    return { label, operator: `before:${dayToken(shiftDay(span.to, 1), ctx.today)}`, used };
  }
  return {
    label: s.date(spanLabel(span, ctx.today)),
    operator: `date:${spanToken(span, ctx.today)}`,
    used,
  };
}

/** A category named by up to three words from `at`, longest first. */
function categoryAt(words: readonly string[], at: number, ctx: QueryContext): Offer | null {
  for (let used = Math.min(3, words.length - at); used >= 1; used -= 1) {
    const found = findCategory(words.slice(at, at + used).join(' '), ctx);
    if (found !== null) {
      return { label: t.search.suggest.in(found.label), operator: `in:${found.handle}`, used };
    }
  }
  return null;
}

/**
 * The offer that starts at word `at`: a date phrase of more than one word or of letters only
 * ("dec", "today", never a bare number), an amount limit, a category, or a member.
 */
function offerAt(words: readonly string[], at: number, ctx: QueryContext): Offer | null {
  const word = words[at] ?? '';
  const days = daysAt(words, at, ctx.today);
  if (days !== null && (days.used > 1 || /^\p{L}+$/u.test(word))) {
    return dateOffer(days.span, days.used, ctx);
  }
  const limit = LIMITS[word];
  const amount = parseAmount(words[at + 1] ?? '');
  if (limit !== undefined && amount !== null) {
    const money = amountLabel(amount, ctx.currency);
    const label =
      limit === '>' ? t.search.suggest.totalOver(money) : t.search.suggest.totalUnder(money);
    return { label, operator: `${limit}${amountToken(amount)}`, used: 2 };
  }
  const member = word === 'me' ? null : findMember(word, ctx);
  const memberOffer = member && {
    label: t.search.suggest.paid(member.name),
    operator: `paid:${member.handle}`,
    used: 1,
  };
  return categoryAt(words, at, ctx) ?? memberOffer;
}

/** Runs of plain words outside brackets: the only words a phrase can be made of. */
function plainRuns(lexemes: readonly Lexeme[], ctx: QueryContext): Lexeme[][] {
  const runs: Lexeme[][] = [[]];
  let depth = 0;
  for (const l of lexemes) {
    if (l.kind === 'open') depth += 1;
    if (l.kind === 'close') depth = Math.max(0, depth - 1);
    const plain =
      depth === 0 && l.kind === 'word' && !l.minus && readWord(l.text, ctx).kind === 'text';
    if (plain) runs.at(-1)?.push(l);
    else runs.push([]);
  }
  return runs.filter((run) => run.length > 0);
}

/** The suggestion for a query, or null when no phrase in it reads as a filter. */
export function suggestFilter(query: string, ctx: QueryContext): QuerySuggestion | null {
  for (const run of plainRuns(lex(query), ctx)) {
    const words = run.map((l) => foldText(l.text));
    for (let at = 0; at < run.length; at += 1) {
      const offer = offerAt(words, at, ctx);
      const first = run[at];
      const last = run[at + (offer?.used ?? 1) - 1];
      if (offer === null || first === undefined || last === undefined) continue;
      const { label, operator } = offer;
      return {
        label,
        operator,
        query: `${query.slice(0, first.start)}${operator}${query.slice(last.end)}`,
      };
    }
  }
  return null;
}
