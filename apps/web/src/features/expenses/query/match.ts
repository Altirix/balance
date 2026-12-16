import { inRange } from '../search/match';
import type { ExpenseRow } from '../view';
import type { QueryDoc } from './doc';
import type { Filter, ParsedQuery, QueryNode } from './model';

function personMatches(doc: QueryDoc, filter: Extract<Filter, { memberId: string }>): boolean {
  const id = filter.memberId;
  switch (filter.key) {
    case 'paid':
      return doc.payers.has(id);
    case 'with':
      return doc.sharers.has(id);
    case 'owes':
      return doc.owing.has(id);
    case 'owed':
      return doc.owed.has(id);
    default:
      return doc.payers.has(id) || doc.sharers.has(id);
  }
}

function dateMatches(date: string, filter: Extract<Filter, { key: 'date' }>): boolean {
  const { span, how } = filter;
  if (how === 'after') return date > span.to;
  if (how === 'before') return date < span.from;
  return date >= span.from && date <= span.to;
}

/** True when the expense meets one filter. An error filter meets nothing. */
export function filterMatches(doc: QueryDoc, filter: Filter): boolean {
  switch (filter.key) {
    case 'in':
      return filter.categoryIds.has(doc.categoryId);
    case 'date':
      return dateMatches(doc.date, filter);
    case 'amount':
      return doc.totals.some((a) => inRange(a, filter.test));
    case 'has':
      return filter.what === 'receipt' ? doc.hasReceipt : doc.hasNote;
    case 'item':
      return doc.items.includes(filter.text);
    case 'split':
      return doc.split === filter.kind;
    case 'cur':
      return doc.currency === filter.code;
    case 'is':
      return filter.what === 'recurring'
        ? doc.recurring
        : filter.what === 'pending'
          ? doc.pending
          : doc.refund;
    case 'error':
      return false;
    default:
      return personMatches(doc, filter);
  }
}

/** True when the expense meets the node. */
export function nodeMatches(doc: QueryDoc, node: QueryNode): boolean {
  switch (node.kind) {
    case 'text':
      return doc.text.includes(node.text);
    case 'filter':
      return filterMatches(doc, node.filter);
    case 'not':
      return !nodeMatches(doc, node.child);
    case 'or':
      return node.children.some((c) => nodeMatches(doc, c));
    default:
      return node.children.every((c) => nodeMatches(doc, c));
  }
}

/** A test for one row: true when its search data meets every term. No terms passes every row. */
export function queryMatcher(
  docs: ReadonlyMap<string, QueryDoc>,
  parsed: ParsedQuery,
): (row: ExpenseRow) => boolean {
  if (parsed.terms.length === 0) return () => true;
  return (row) => {
    const doc = docs.get(row.id);
    return doc !== undefined && parsed.terms.every((t) => nodeMatches(doc, t));
  };
}
