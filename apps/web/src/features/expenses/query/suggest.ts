import { t } from '../../../i18n';
import {
  foldText,
  parseQuery,
  type DateTest,
  type RangeTest,
  type SearchTerm,
} from '../search/parse';
import { SEARCH_RULES } from '../search/words';
import {
  amountLabel,
  amountTestLabel,
  amountToken,
  dayLabel,
  dayToken,
  spanLabel,
  spanToken,
} from './labels';
import { lex, type Lexeme } from './lex';
import type { QueryContext } from './model';
import { findCategory, findMember, readWord } from './read';
import { addDays, parseDateValue, type DaySpan } from './values';

/**
 * The "Filter instead?" card (option B, project file balance-design/build/search-syntax.md).
 * Natural phrases never filter; the first one that reads as a filter is offered as the operator
 * it looks like. The parser of PR 28 reads the phrases.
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
}

/** Runs of plain words outside brackets: the only words a phrase can be made of. */
function plainRuns(lexemes: readonly Lexeme[], ctx: QueryContext): Lexeme[][] {
  const runs: Lexeme[][] = [];
  let run: Lexeme[] = [];
  let depth = 0;
  const flush = () => {
    if (run.length > 0) runs.push(run);
    run = [];
  };
  for (const l of lexemes) {
    if (l.kind === 'open') depth += 1;
    if (l.kind === 'close') depth = Math.max(0, depth - 1);
    const plain =
      depth === 0 && l.kind === 'word' && !l.minus && readWord(l.text, ctx).kind === 'text';
    if (plain) run.push(l);
    else flush();
  }
  flush();
  return runs;
}

/** The days a phrase date stands for, the most recent when it has no year. */
function spanOf(date: DateTest, ctx: QueryContext): DaySpan | null {
  if ('from' in date) return date;
  const month = (t.search.months[date.month - 1] ?? '').toLowerCase();
  return parseDateValue(date.day === null ? month : `${date.day}${month}`, ctx.today);
}

function dateOffer(date: DateTest, ctx: QueryContext): Offer | null {
  const span = spanOf(date, ctx);
  if (span === null) return null;
  const s = t.search.suggest;
  if (span.to === SEARCH_RULES.lastDay) {
    return {
      label: s.dateSince(dayLabel(span.from, ctx.today)),
      operator: `after:${dayToken(addDays(span.from, -1), ctx.today)}`,
    };
  }
  if (span.from === SEARCH_RULES.firstDay) {
    return {
      label: s.dateUntil(dayLabel(span.to, ctx.today)),
      operator: `before:${dayToken(addDays(span.to, 1), ctx.today)}`,
    };
  }
  return {
    label: s.date(spanLabel(span, ctx.today)),
    operator: `date:${spanToken(span, ctx.today)}`,
  };
}

function rangeOffer(range: RangeTest, ctx: QueryContext): Offer {
  const s = t.search.suggest;
  const { min, max } = range;
  if (min !== null && max !== null) {
    return {
      label: s.total(amountTestLabel(range, ctx.currency)),
      operator: `amount:${amountToken(min)}..${amountToken(max)}`,
    };
  }
  if (min !== null) {
    const amount = amountLabel(min, ctx.currency);
    return range.minIncluded
      ? { label: s.totalAtLeast(amount), operator: `>=${amountToken(min)}` }
      : { label: s.totalOver(amount), operator: `>${amountToken(min)}` };
  }
  const limit = max ?? { units: 0, scale: 0 };
  const amount = amountLabel(limit, ctx.currency);
  return range.maxIncluded
    ? { label: s.totalAtMost(amount), operator: `<=${amountToken(limit)}` }
    : { label: s.totalUnder(amount), operator: `<${amountToken(limit)}` };
}

/** A phrase of more than one word, or one word made of letters ("dec", "today"): never a bare number. */
function isPhrase(term: SearchTerm): boolean {
  return term.text.includes(' ') || /^\p{L}+$/u.test(term.text);
}

/** The date or amount a phrase stands for. */
function phraseOffer(term: SearchTerm, used: number, ctx: QueryContext): Offer | null {
  if (isPhrase(term) && term.date !== undefined) return dateOffer(term.date, ctx);
  if (used > 1 && term.range !== undefined) return rangeOffer(term.range, ctx);
  return null;
}

/** A category named by up to three words from `at`, longest first. */
function categoryAt(
  words: readonly Lexeme[],
  at: number,
  ctx: QueryContext,
): { offer: Offer; used: number } | null {
  for (let used = Math.min(3, words.length - at); used >= 1; used -= 1) {
    const text = words
      .slice(at, at + used)
      .map((w) => w.text)
      .join(' ');
    const found = findCategory(text, ctx);
    if (found !== null)
      return {
        offer: { label: t.search.suggest.in(found.label), operator: `in:${found.handle}` },
        used,
      };
  }
  return null;
}

function memberAt(word: Lexeme, ctx: QueryContext): Offer | null {
  if (foldText(word.text) === 'me') return null;
  const found = findMember(word.text, ctx);
  return found === null
    ? null
    : { label: t.search.suggest.paid(found.name), operator: `paid:${found.handle}` };
}

/** The first offer in one run of plain words, and the words it replaces. */
function offerIn(
  run: readonly Lexeme[],
  ctx: QueryContext,
): { offer: Offer; from: number; to: number } | null {
  const terms = parseQuery(run.map((l) => l.text).join(' '), ctx.today);
  let at = 0;
  for (const term of terms) {
    if (at >= run.length) break;
    const used = term.text.split(' ').length;
    const offer = phraseOffer(term, used, ctx);
    if (offer !== null) return { offer, from: at, to: at + used - 1 };
    const category = categoryAt(run, at, ctx);
    if (category !== null) return { offer: category.offer, from: at, to: at + category.used - 1 };
    const member = used === 1 ? memberAt(run[at] as Lexeme, ctx) : null;
    if (member !== null) return { offer: member, from: at, to: at };
    at += used;
  }
  return null;
}

/** The suggestion for a query, or null when no phrase in it reads as a filter. */
export function suggestFilter(query: string, ctx: QueryContext): QuerySuggestion | null {
  for (const run of plainRuns(lex(query), ctx)) {
    const found = offerIn(run, ctx);
    if (found === null) continue;
    const first = run[found.from] as Lexeme;
    const last = run[found.to] as Lexeme;
    return {
      ...found.offer,
      query: `${query.slice(0, first.start)}${found.offer.operator}${query.slice(last.end)}`,
    };
  }
  return null;
}
