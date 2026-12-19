import type { ProjectionState } from '@balance/core';
import { daysBetween } from '../../group/format';
import {
  asksForPayments,
  parseSearch,
  paymentDocOf,
  queryContextOf,
  queryDocs,
  queryMatcher,
  type QueryContext,
  type QueryDoc,
} from './query';
import { listExpenseRows, listPaymentRows, type ExpenseRow, type PaymentRow } from './view';

/*
 * The Expenses list as data: its rows, the search over them, and its days. Built once for each
 * version of the group state, so the screen derives it while rendering.
 */

/** One row of the list: an expense, or a payment between two members. */
export type ListEntry = ExpenseRow | PaymentRow;

export const isPayment = (entry: ListEntry): entry is PaymentRow => 'yourSide' in entry;

export const countPayments = (entries: readonly ListEntry[]) => entries.filter(isPayment).length;

/** Sum of the expenses' group-currency amounts: refunds count as negative, payments not at all. */
export const sumOf = (entries: readonly ListEntry[]) =>
  entries.reduce((sum, r) => (isPayment(r) ? sum : sum + r.baseAmount), 0);

/** Both lists (each newest first) as one: bigger date first, same date the later entry first. */
export function mergeEntries(
  expenses: readonly ExpenseRow[],
  payments: readonly PaymentRow[],
): ListEntry[] {
  return [...expenses, ...payments].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  );
}

/** The list of one member on one day, and the search over it. */
export interface ExpenseList {
  rows: readonly ExpenseRow[];
  payments: readonly PaymentRow[];
  /** What the search reads names and dates with. */
  ctx: QueryContext;
  /**
   * The rows a query shows. With no search, payments sit between the expenses (16 Dec pick B). A
   * search looks at expenses only, unless it asks for `is:payment`: then payments join it.
   */
  rowsFor: (query: string) => readonly ListEntry[];
}

/** Results kept for each list: the search and the counts of the filter sheets. */
const KEPT_QUERIES = 200;

/** Lists built for a state, by member and day. A new state builds them again. */
const built = new WeakMap<ProjectionState, Map<string, ExpenseList>>();

/** The list of `state` for `memberId` on `today`: the same object until the state changes. */
export function expenseList(state: ProjectionState, memberId: string, today: string): ExpenseList {
  const lists = built.get(state) ?? new Map<string, ExpenseList>();
  built.set(state, lists);
  const key = `${memberId} ${today}`;
  const known = lists.get(key);
  if (known !== undefined) return known;
  const list = buildList(state, memberId, today);
  lists.set(key, list);
  return list;
}

function buildList(state: ProjectionState, memberId: string, today: string): ExpenseList {
  const rows = listExpenseRows(state, memberId);
  const payments = listPaymentRows(state, memberId);
  const ctx = queryContextOf(state, memberId, today);
  const all = mergeEntries(rows, payments);
  // The search data of every row is built on the first search.
  let docs: Map<string, QueryDoc> | null = null;
  const found = new Map<string, readonly ListEntry[]>();
  const rowsFor = (query: string): readonly ListEntry[] => {
    const parsed = parseSearch(query, ctx);
    if (parsed.terms.length === 0) return all;
    const known = found.get(query);
    if (known !== undefined) return known;
    if (docs === null) {
      docs = queryDocs(state, rows);
      for (const p of payments) docs.set(p.id, paymentDocOf(p));
    }
    const entries = (asksForPayments(parsed) ? all : rows).filter(queryMatcher(docs, parsed));
    if (found.size >= KEPT_QUERIES) found.clear();
    found.set(query, entries);
    return entries;
  };
  return { rows, payments, ctx, rowsFor };
}

export interface ListDay {
  date: string;
  rows: ListEntry[];
  /** The day's expense total over every row of `all`, so a day cut by "Show more" keeps it. */
  total: number;
  /** The day's entries in `all`, for the ≈ of a total with an estimate in it. */
  all: ListEntry[];
  /** True when the day has an expense in `all`: a day of payments only shows no total. */
  hasExpense: boolean;
  /** Days with no expenses lie between this day and the newer one above (the ··· marker). */
  gapBefore: boolean;
}

/** `shown` (newest first) by day. No month heads: a day of another year says its year. */
export function groupDays(shown: readonly ListEntry[], all: readonly ListEntry[]): ListDay[] {
  const byDate = new Map<string, ListEntry[]>();
  for (const r of all) {
    const ofDay = byDate.get(r.date);
    if (ofDay === undefined) byDate.set(r.date, [r]);
    else ofDay.push(r);
  }
  const days: ListDay[] = [];
  for (const row of shown) {
    const last = days.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else {
      const gapBefore = last !== undefined && daysBetween(row.date, last.date) > 1;
      const ofDay = byDate.get(row.date) ?? [];
      days.push({
        date: row.date,
        rows: [row],
        total: sumOf(ofDay),
        all: ofDay,
        hasExpense: ofDay.some((r) => !isPayment(r)),
        gapBefore,
      });
    }
  }
  return days;
}

/**
 * What a link to the list asks for in its router state: to come back to the list as it was
 * (`restoreList`), or a search to start with (Summary's "See in Expenses").
 */
export function listAsk(state: unknown): { restore: boolean; query: string | null } {
  if (typeof state !== 'object' || state === null) return { restore: false, query: null };
  return {
    restore: 'restoreList' in state && state.restoreList === true,
    query: 'query' in state && typeof state.query === 'string' ? state.query : null,
  };
}
