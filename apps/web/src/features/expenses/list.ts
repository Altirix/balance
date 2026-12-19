import type { ProjectionState } from '@balance/core';
import { matchPath } from '../../app/router';
import { PAYMENT_FROM_EXPENSES } from '../layout/panels';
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
import { byDay, type Day } from './list-model';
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

export interface ExpenseList {
  rows: readonly ExpenseRow[];
  payments: readonly PaymentRow[];
  /** What the search reads names and dates with. */
  ctx: QueryContext;
  /**
   * With no search, payments sit between the expenses (16 Dec pick B). A search looks at expenses
   * only, unless it asks for `is:payment`.
   */
  rowsFor: (query: string) => readonly ListEntry[];
}

/** Results kept for each list: the search and the counts of the filter sheets. */
const KEPT_QUERIES = 200;

const built = new WeakMap<ProjectionState, Map<string, ExpenseList>>();

/** The list of `state` for `memberId` on `today`: the same object until the state changes. */
export function expenseList(state: ProjectionState, memberId: string, today: string): ExpenseList {
  const lists = built.get(state) ?? new Map<string, ExpenseList>();
  built.set(state, lists);
  const key = `${memberId} ${today}`;
  const known = lists.get(key);
  if (known !== undefined) return known;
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
    const cached = found.get(query);
    if (cached !== undefined) return cached;
    if (docs === null) {
      docs = queryDocs(state, rows);
      for (const p of payments) docs.set(p.id, paymentDocOf(p));
    }
    const entries = (asksForPayments(parsed) ? all : rows).filter(queryMatcher(docs, parsed));
    if (found.size >= KEPT_QUERIES) found.clear();
    found.set(query, entries);
    return entries;
  };
  const list = { rows, payments, ctx, rowsFor };
  lists.set(key, list);
  return list;
}

export interface ListDay extends Day<ListEntry> {
  /** The day's expense total over every row of the day. */
  total: number;
  /** A day of payments only shows no total. */
  hasExpense: boolean;
}

export function groupDays(shown: readonly ListEntry[], all: readonly ListEntry[]): ListDay[] {
  return byDay(shown, all).map((day) => ({
    ...day,
    total: sumOf(day.all),
    hasExpense: day.all.some((r) => !isPayment(r)),
  }));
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

/** Panels beside the list that show one of its rows (features/layout/panels.ts). */
const OPEN_ROW_PATHS: readonly { path: string; param: string }[] = [
  { path: PAYMENT_FROM_EXPENSES, param: 'paymentId' },
  { path: '/expenses/:expenseId', param: 'expenseId' },
  { path: '/expenses/:expenseId/edit', param: 'expenseId' },
];

/**
 * On a wide window an expense or payment opens in a panel beside the list, from the list or from
 * another screen (Activity, Balances' Recently). Its row is marked: it comes into view and
 * flashes once (styles/expenses.css). The mark follows the address.
 */
export function openRowId(pathname: string): string | null {
  for (const { path, param } of OPEN_ROW_PATHS) {
    const match = matchPath(path, pathname);
    if (match !== null) return match.params[param] ?? null;
  }
  return null;
}
