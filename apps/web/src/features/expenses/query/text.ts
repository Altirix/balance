import { t } from '../../../i18n';
import {
  specOf,
  type ErrorFilter,
  type Filter,
  isKeyFilter,
  type Part,
  type QueryContext,
} from './keys';
import type { ParsedQuery, QueryHint, QueryNode } from './parse';

/**
 * What the search says about a query: the chips of the filter row, the hints under the field,
 * and the text of the empty list.
 */

/** One chip of the filter row: what it says, and where its words stand in the query. */
export interface QueryChip {
  label: string;
  /** A value the search cannot read: a red chip. */
  error: boolean;
  /** The chip shows the typed text itself (an OR, NOT or bracket group): drawn in mono. */
  raw: boolean;
  start: number;
  end: number;
}

/** A typed name as the error chip shows it: "No member Bob" for `paid:bob`. */
function shownValue(filter: ErrorFilter): string {
  const named = filter.problem === 'member' || filter.problem === 'category';
  return named ? filter.value.charAt(0).toUpperCase() + filter.value.slice(1) : filter.value;
}

/** The chip of filters on one key, or null when they do not make one. */
function chipOf(filters: readonly Filter[], ctx: QueryContext): string | null {
  const [first] = filters;
  if (first?.key === 'error') return t.search.errors[first.problem](shownValue(first));
  if (first === undefined || filters.some((f) => f.key !== first.key)) return null;
  return specOf(first.key).chip(filters.filter(isKeyFilter), ctx);
}

/** What the chip of one filter says. */
export function filterLabel(filter: Filter, ctx: QueryContext): string {
  return chipOf([filter], ctx) ?? '';
}

/**
 * A term that shows as one plain chip: a filter, or an OR of one key that makes one chip
 * ("Paid by Ines or Tiago"). Its filters and its label; null for any other term.
 */
export function groupOf(node: QueryNode, ctx: QueryContext) {
  const children = node.kind === 'or' ? node.children : [node];
  const filters = children.flatMap((child) => (child.kind === 'filter' ? [child.filter] : []));
  if (node.kind !== 'filter' && node.kind !== 'or') return null;
  if (filters.length < children.length || (filters.length > 1 && filters[0]?.key === 'error')) {
    return null;
  }
  const label = chipOf(filters, ctx);
  return label === null ? null : { filters, label };
}

/** Every filter in a term, NOTs and brackets included. */
function filtersIn(node: QueryNode): Filter[] {
  if (node.kind === 'filter') return [node.filter];
  if (node.kind === 'text') return [];
  return node.kind === 'not' ? filtersIn(node.child) : node.children.flatMap(filtersIn);
}

/** Typed text with the brackets the search closed for it: "(taxi OR uber" shows "(taxi OR uber)". */
function closeBrackets(text: string): string {
  let open = 0;
  for (const ch of text.replace(/"[^"]*"?/g, '')) {
    if (ch === '(') open += 1;
    else if (ch === ')' && open > 0) open -= 1;
  }
  return text + ')'.repeat(open);
}

function chipLabel(node: QueryNode, query: string, ctx: QueryContext) {
  const group = groupOf(node, ctx);
  if (group !== null) return { label: group.label, raw: false };
  if (node.kind === 'not' && node.child.kind === 'text') {
    return { label: t.search.chips.notText(node.child.text), raw: false };
  }
  return { label: closeBrackets(query.slice(node.start, node.end).trim()), raw: true };
}

/** Chips for the filters of a query. Plain text stays in the field and has no chip. */
export function queryChips(parsed: ParsedQuery, query: string, ctx: QueryContext): QueryChip[] {
  return parsed.terms
    .filter((node) => node.kind !== 'text')
    .map((node) => ({
      ...chipLabel(node, query, ctx),
      error: filtersIn(node).some((f) => f.key === 'error'),
      start: node.start,
      end: node.end,
    }));
}

/** The query without the words from `start` to `end`: what a chip's × leaves. */
export function removeSpan(query: string, start: number, end: number): string {
  const before = query.slice(0, start).replace(/\s+$/, '');
  const after = query.slice(end).replace(/^\s+/, '');
  return before === '' || after === '' ? before + after : `${before} ${after}`;
}

/** What a hint under the field says: the words, then the operator in mono. */
export function hintParts(hint: QueryHint): { lead: string; code: string } {
  return hint.kind === 'unknownKey'
    ? t.search.hints.unknownKey(hint.key)
    : t.search.hints[hint.kind];
}

/** A hint as one line of text. */
export function hintText(hint: QueryHint): string {
  const { lead, code } = hintParts(hint);
  return lead + code;
}

/**
 * What the empty list says (gap 57, approved 13 Dec): with a red chip, what is wrong; with only
 * words, that no expense has them; with only plain filters, the filters in words ("No groceries
 * or transport over €200."); otherwise "Nothing matches your search."
 */
export interface NoResults {
  kind: 'error' | 'text' | 'filters' | 'other';
  text: string;
}

/** The sentence part of a term that is one plain chip. */
function phraseOf(term: QueryNode, ctx: QueryContext): Part | null {
  const filters = groupOf(term, ctx)?.filters ?? [];
  const first = filters[0];
  if (first === undefined || first.key === 'error') return null;
  return specOf(first.key).phrase(filters.filter(isKeyFilter), ctx);
}

/** "groceries or transport over €200", or null when the filters do not make one sentence. */
function filtersSentence(terms: readonly QueryNode[], ctx: QueryContext): string | null {
  const parts: Part[] = [];
  for (const term of terms) {
    const part = phraseOf(term, ctx);
    if (part === null) return null;
    parts.push(part);
  }
  const text = (slot: Part['slot']) =>
    parts.filter((part) => part.slot === slot).map((part) => part.text);
  const p = t.search.empty.phrase;
  const [category, ...more] = text('category');
  if (more.length > 0) return null;
  const noun =
    category ??
    (text('payments').length > 0
      ? p.payments
      : text('refunds').length > 0
        ? p.refunds
        : p.expenses);
  return [text('recurring').length > 0 ? p.recurring : null, noun, ...text('rest')]
    .filter((word) => word !== null)
    .join(' ');
}

/** What the empty list says for this query. */
export function noResultsText(parsed: ParsedQuery, query: string, ctx: QueryContext): NoResults {
  const e = t.search.empty;
  const error = parsed.terms.flatMap(filtersIn).find((f) => f.key === 'error');
  if (error !== undefined) {
    return { kind: 'error', text: e.fix[error.problem](shownValue(error), error.op) };
  }
  if (parsed.terms.every((n) => n.kind === 'text')) {
    return { kind: 'text', text: e.noText(query.trim()) };
  }
  const sentence = filtersSentence(parsed.terms, ctx);
  return sentence === null
    ? { kind: 'other', text: e.other }
    : { kind: 'filters', text: e.noFilters(sentence) };
}
