import { t } from '../../../i18n';
import { amountTestLabel, spanLabel } from './labels';
import type { Filter, ParsedQuery, PersonKey, QueryContext, QueryHint, QueryNode } from './model';

/** One chip of the filter row: what it says, and where its words stand in the query. */
export interface QueryChip {
  label: string;
  /** A value the search cannot read: a red chip. */
  error: boolean;
  start: number;
  end: number;
}

type PersonFilter = Extract<Filter, { key: PersonKey }>;

const isPerson = (f: Filter): f is PersonFilter =>
  f.key === 'paid' ||
  f.key === 'with' ||
  f.key === 'involved' ||
  f.key === 'owes' ||
  f.key === 'owed';

function personLabel(key: PersonKey, name: string, me: boolean): string {
  const c = t.search.chips;
  switch (key) {
    case 'paid':
      return me ? c.paidMe : c.paid(name);
    case 'with':
      return me ? c.withMe : c.with(name);
    case 'owes':
      return me ? c.owesMe : c.owes(name);
    case 'owed':
      return me ? c.owedMe : c.owed(name);
    default:
      return me ? c.involvedMe : c.involved(name);
  }
}

function errorLabel(filter: Extract<Filter, { key: 'error' }>): string {
  return t.search.errors[filter.problem](filter.value);
}

/** What the chip of one filter says. */
export function filterLabel(filter: Filter, ctx: QueryContext): string {
  const c = t.search.chips;
  if (isPerson(filter)) return personLabel(filter.key, filter.name, filter.me);
  switch (filter.key) {
    case 'in':
      return c.in(filter.label);
    case 'date': {
      const when = spanLabel(filter.span, ctx.today);
      return filter.how === 'on' ? when : filter.how === 'after' ? c.after(when) : c.before(when);
    }
    case 'amount':
      return amountTestLabel(filter.test, ctx.currency);
    case 'has':
      return filter.what === 'receipt' ? c.hasReceipt : c.hasNote;
    case 'item':
      return c.item(filter.text);
    case 'split':
      return c.split[filter.kind];
    case 'cur':
      return c.currency(filter.code);
    case 'is':
      return c[filter.what];
    default:
      return errorLabel(filter);
  }
}

function hasError(node: QueryNode): boolean {
  switch (node.kind) {
    case 'filter':
      return node.filter.key === 'error';
    case 'not':
      return hasError(node.child);
    case 'or':
    case 'and':
      return node.children.some(hasError);
    default:
      return false;
  }
}

/** `paid:ines OR paid:tiago` on one key: "Paid by Ines or Tiago". Null for any other OR. */
function sameKeyLabel(children: readonly QueryNode[]): string | null {
  const filters: Filter[] = [];
  for (const child of children) {
    if (child.kind !== 'filter') return null;
    filters.push(child.filter);
  }
  const key = filters[0]?.key;
  if (filters.some((f) => f.key !== key)) return null;
  if (filters.every(isPerson)) {
    const names = filters.map((f) => (f.me ? t.search.chips.me : f.name));
    return personLabel((filters[0] as PersonFilter).key, t.search.chips.or(names), false);
  }
  if (key === 'in') {
    return t.search.chips.in(
      t.search.chips.or(filters.map((f) => (f.key === 'in' ? f.label : ''))),
    );
  }
  return null;
}

function nodeLabel(node: QueryNode, query: string, ctx: QueryContext): string {
  if (node.kind === 'filter') return filterLabel(node.filter, ctx);
  if (node.kind === 'not' && node.child.kind === 'text')
    return t.search.chips.notText(node.child.text);
  if (node.kind === 'or') {
    const merged = sameKeyLabel(node.children);
    if (merged !== null) return merged;
  }
  return query.slice(node.start, node.end).trim();
}

/** Chips for the filters of a query. Plain text stays in the field and has no chip. */
export function queryChips(parsed: ParsedQuery, query: string, ctx: QueryContext): QueryChip[] {
  return parsed.terms
    .filter((node) => node.kind !== 'text')
    .map((node) => ({
      label: nodeLabel(node, query, ctx),
      error: hasError(node),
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

/** What a hint under the field says. */
export function hintText(hint: QueryHint): string {
  const h = t.search.hints;
  switch (hint.kind) {
    case 'unknown-key':
      return h.unknownKey(hint.key);
    case 'closed-bracket':
      return h.closedBracket;
    case 'extra-bracket':
      return h.extraBracket;
    default:
      return h.extraOr;
  }
}
