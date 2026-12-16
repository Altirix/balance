import { removeSpan } from './chips';
import type { Filter, ParsedQuery, QueryContext, QueryNode } from './model';

/**
 * The Category and Paid by sheets of the filter row (boards ExpensesFilterCategory,
 * ExpensesFilterPaidBy, gaps 54 and 60): which values the query already picks, and the query with
 * a new pick written in. Several ticks write one OR (`in:eating-out OR in:transport`).
 */

/** The operator a sheet writes: `in:` for a top-level category, `paid:` for a member. */
export type PickKey = 'in' | 'paid';

/** What the query picks for one key: the ids, and where their operators stand in the query. */
export interface Picked {
  ids: string[];
  spans: { start: number; end: number }[];
}

/** The top-level category an `in:` filter names, or the member a `paid:` filter names. */
function idOf(filter: Filter, key: PickKey, ctx: QueryContext): string | null {
  if (key === 'paid') return filter.key === 'paid' ? filter.memberId : null;
  if (filter.key !== 'in') return null;
  // A top-level category's filter holds the category itself; a sub-category's does not hold a parent.
  return (
    ctx.categories.find((c) => c.parentId === null && filter.categoryIds.has(c.id))?.id ?? null
  );
}

/** The ids of a top-level term the sheet owns: one operator of the key, or an OR of only those. */
function idsOf(node: QueryNode, key: PickKey, ctx: QueryContext): string[] | null {
  if (node.kind === 'filter') {
    const id = idOf(node.filter, key, ctx);
    return id === null ? null : [id];
  }
  if (node.kind !== 'or') return null;
  const ids: string[] = [];
  for (const child of node.children) {
    const id = child.kind === 'filter' ? idOf(child.filter, key, ctx) : null;
    if (id === null) return null;
    ids.push(id);
  }
  return ids;
}

/** What the query picks for the sheet of `key`. A NOT, a mixed OR or a sub-category stays out. */
export function pickedOf(parsed: ParsedQuery, key: PickKey, ctx: QueryContext): Picked {
  const ids: string[] = [];
  const spans: Picked['spans'] = [];
  for (const node of parsed.terms) {
    const found = idsOf(node, key, ctx);
    if (found === null) continue;
    for (const id of found) if (!ids.includes(id)) ids.push(id);
    spans.push({ start: node.start, end: node.end });
  }
  return { ids, spans };
}

/** The operator that picks one id: `paid:me`, `paid:ines`, `in:eating-out`. */
export function pickOperator(key: PickKey, id: string, ctx: QueryContext): string {
  if (key === 'paid') {
    if (id === ctx.meId) return 'paid:me';
    return `paid:${ctx.members.find((m) => m.id === id)?.handle ?? id}`;
  }
  return `in:${ctx.categories.find((c) => c.id === id)?.handle ?? id}`;
}

/** The operator text for the ticked ids: one, or several joined with OR. Empty for none. */
export function pickText(key: PickKey, ids: readonly string[], ctx: QueryContext): string {
  return ids.map((id) => pickOperator(key, id, ctx)).join(' OR ');
}

/** The query without the sheet's old operators: what the other filters leave. */
export function withoutPicked(query: string, picked: Picked): string {
  let out = query;
  for (const span of [...picked.spans].sort((a, b) => b.start - a.start)) {
    out = removeSpan(out, span.start, span.end);
  }
  return out.trim();
}

/** The query with the sheet's operators replaced by the ticked ids, written at the end. */
export function withPicks(
  query: string,
  picked: Picked,
  key: PickKey,
  ids: readonly string[],
  ctx: QueryContext,
): string {
  const rest = withoutPicked(query, picked);
  const text = pickText(key, ids, ctx);
  if (text === '') return rest;
  return rest === '' ? `${text} ` : `${rest} ${text} `;
}
