import { t } from '../../../i18n';
import { isSameKeyOr, shownValue } from './chips';
import { amountLabel, dayLabel, spanLabel } from './labels';
import type { Filter, ParsedQuery, PersonKey, QueryContext, QueryNode } from './model';

/**
 * What the empty list says (gap 57, approved 13 Dec): with a red chip, what is wrong; with only
 * words, that no expense has them; with only plain filters, the filters in words ("No groceries
 * or transport over €200."); otherwise "Nothing matches your search."
 */
export type NoResults =
  | { kind: 'error'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'filters'; text: string }
  | { kind: 'other'; text: string };

const p = () => t.search.empty.phrase;

function firstError(node: QueryNode): Extract<Filter, { key: 'error' }> | null {
  switch (node.kind) {
    case 'filter':
      return node.filter.key === 'error' ? node.filter : null;
    case 'not':
      return firstError(node.child);
    case 'text':
      return null;
    default:
      for (const c of node.children) {
        const e = firstError(c);
        if (e !== null) return e;
      }
      return null;
  }
}

type PersonFilter = Extract<Filter, { key: PersonKey }>;

function personPhrase(filters: readonly PersonFilter[]): string {
  const first = filters[0] as PersonFilter;
  const onlyMe = filters.length === 1 && first.me;
  const names = filters.map((f) => (f.me ? p().you : f.name)).join(p().or);
  switch (first.key) {
    case 'paid':
      return p().paid(names);
    case 'with':
      return p().with(names);
    case 'owes':
      return onlyMe ? p().owesYou : p().owes(names);
    case 'owed':
      return onlyMe ? p().owedYou : p().owed(names);
    default:
      return onlyMe ? p().mine : p().involved(names);
  }
}

function datePhrase(filter: Extract<Filter, { key: 'date' }>, ctx: QueryContext): string {
  const { span, how } = filter;
  if (how === 'after') return p().after(spanLabel(span, ctx.today));
  if (how === 'before') return p().before(spanLabel(span, ctx.today));
  if (span.from === span.to) return p().on(dayLabel(span.from, ctx.today));
  const label = spanLabel(span, ctx.today);
  // A month or a year reads "in Dec"; any other span "from 3 Jun to 7 Jun".
  if (!label.includes('–')) return p().inPeriod(label);
  return p().range(dayLabel(span.from, ctx.today), dayLabel(span.to, ctx.today));
}

function amountPhrase(filter: Extract<Filter, { key: 'amount' }>, ctx: QueryContext): string {
  const { min, max, minIncluded, maxIncluded } = filter.test;
  const money = (v: NonNullable<typeof min>) => amountLabel(v, ctx.currency);
  if (min !== null && max !== null) {
    const a = money(min);
    const b = money(max);
    return p().of(a === b ? a : t.search.amountRange(a, b));
  }
  if (min !== null) return (minIncluded ? p().atLeast : p().over)(money(min));
  if (max !== null) return (maxIncluded ? p().atMost : p().under)(money(max));
  return '';
}

/** The words for one filter after the noun, or null for a filter that changes the noun. */
function phraseOf(filter: Filter, ctx: QueryContext): string | null {
  switch (filter.key) {
    case 'date':
      return datePhrase(filter, ctx);
    case 'amount':
      return amountPhrase(filter, ctx);
    case 'has':
      return filter.what === 'receipt' ? p().hasReceipt : p().hasNote;
    case 'item':
      return p().item(filter.text);
    case 'split':
      return p().split[filter.kind];
    case 'cur':
      return p().currency(filter.code);
    case 'is':
      return filter.what === 'pending' ? p().pending : null;
    case 'in':
    case 'error':
      return null;
    default:
      return personPhrase([filter]);
  }
}

/** The filters of a node that is one plain chip: a filter, or an OR of one key. */
function plainFilters(node: QueryNode): Filter[] | null {
  if (node.kind === 'filter') return [node.filter];
  if (isSameKeyOr(node) && node.kind === 'or') {
    return node.children
      .map((c) => (c.kind === 'filter' ? c.filter : null))
      .filter((f) => f !== null);
  }
  return null;
}

/** The parts of the "No ..." sentence: the noun, an adjective, and the words after it. */
interface Sentence {
  categories: string | null;
  refunds: boolean;
  recurring: boolean;
  rest: string[];
}

/** Adds one chip's filters to the sentence. False when they do not fit in one. */
function addGroup(out: Sentence, group: readonly Filter[], ctx: QueryContext): boolean {
  const first = group[0] as Filter;
  if (first.key === 'in') {
    if (out.categories !== null) return false;
    out.categories = group.map((f) => (f.key === 'in' ? f.label.toLowerCase() : '')).join(p().or);
    return true;
  }
  if (first.key === 'is' && first.what !== 'pending' && group.length === 1) {
    if (first.what === 'refund') out.refunds = true;
    else out.recurring = true;
    return true;
  }
  if (group.every((f) => f.key === first.key && 'memberId' in f)) {
    out.rest.push(personPhrase(group as PersonFilter[]));
    return true;
  }
  const phrase = group.length === 1 ? phraseOf(first, ctx) : null;
  if (phrase === null) return false;
  out.rest.push(phrase);
  return true;
}

/** "groceries or transport over €200", or null when the filters do not make one sentence. */
function filtersSentence(groups: readonly Filter[][], ctx: QueryContext): string | null {
  const out: Sentence = { categories: null, refunds: false, recurring: false, rest: [] };
  for (const group of groups) if (!addGroup(out, group, ctx)) return null;
  const noun = out.categories ?? (out.refunds ? p().refunds : p().expenses);
  return [out.recurring ? p().recurring : null, noun, ...out.rest]
    .filter((x) => x !== null)
    .join(' ');
}

/** What the empty list says for this query. */
export function noResultsText(parsed: ParsedQuery, query: string, ctx: QueryContext): NoResults {
  const e = t.search.empty;
  for (const term of parsed.terms) {
    const error = firstError(term);
    if (error !== null) {
      return { kind: 'error', text: e.fix[error.problem](shownValue(error), error.op) };
    }
  }
  if (parsed.terms.every((n) => n.kind === 'text')) {
    return { kind: 'text', text: e.noText(query.trim()) };
  }
  const groups = parsed.terms.map(plainFilters);
  if (groups.every((g) => g !== null)) {
    const sentence = filtersSentence(groups as Filter[][], ctx);
    if (sentence !== null) return { kind: 'filters', text: e.noFilters(sentence) };
  }
  return { kind: 'other', text: e.other };
}
