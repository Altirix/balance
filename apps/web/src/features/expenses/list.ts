import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { daysBetween } from '../../group/format';
import { categoryVisual, type CategoryVisual } from '../../components/category-visual';
import {
  categoryParentId,
  type ExpenseRecord,
  isOpenReceipt,
  type ProjectionState,
  refundStatus,
  resolveCategory,
} from '@balance/core';
import { t } from '../../i18n';
import { memberName } from './data';
import type { ExpenseCreatedPayload, Item } from '@balance/schema';
import { matchPath } from '../../app/router';
import { PAYMENT_FROM_EXPENSES } from '../../app/panels';
import {
  asksForPayments,
  parseSearch,
  paymentDocOf,
  type QueryContext,
  queryContextOf,
  type QueryDoc,
  queryDocs,
  queryMatcher,
} from './query';

/*
 * A list of dated rows, newest first: searched a moment after the last key press, drawn a page at
 * a time, grouped by day, with the row open in a panel beside it found and drawn. Back finds the
 * list where it was left: its scroll place, how many rows show, and the search.
 */

export interface Day<R> {
  date: string;
  rows: R[];
  /** Every row of the day, so a day cut by "Show more" keeps its total. */
  all: R[];
  /** Days with no rows lie between this day and the newer one above (the ··· marker). */
  gapBefore: boolean;
}

/** `shown` (newest first) by day. No month heads: a day of another year says its year. */
export function byDay<R extends { date: string }>(
  shown: readonly R[],
  all: readonly R[],
): Day<R>[] {
  const ofDate = new Map<string, R[]>();
  for (const r of all) {
    const day = ofDate.get(r.date);
    if (day === undefined) ofDate.set(r.date, [r]);
    else day.push(r);
  }
  const days: Day<R>[] = [];
  for (const row of shown) {
    const last = days.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else {
      const gapBefore = last !== undefined && daysBetween(row.date, last.date) > 1;
      days.push({ date: row.date, rows: [row], all: ofDate.get(row.date) ?? [], gapBefore });
    }
  }
  return days;
}

/** Wait after the last key press before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 150;

/** What a list keeps while another screen is open. */
let kept: { key: string; y: number; limit: number; query: string } | null = null;

/** Lists on screen: opening a panel draws the list again while the old one is still up. */
let listsShown = 0;

/** Scrolls the open row's item into view when it comes to be the open one. */
export function bringIntoView(item: HTMLElement | null) {
  if (item === null) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  item.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}

export function useListModel<R extends { id: string }>(opts: {
  /** The group: a kept place belongs to one list. */
  key: string;
  rowsFor: (query: string) => readonly R[];
  /** Coming back (Back, or a link that restores the list) starts where the list was left. */
  comingBack: boolean;
  /** A search to start with ("See in Expenses"). */
  askedQuery: string | null;
  /** The row open in the panel beside the list. */
  openId: string | null;
  pageSize: number;
  /** The list has rows to restore the scroll place over. */
  shown: boolean;
}) {
  const { pageSize } = opts;
  // Read once: Back returns to the same place.
  const [start] = useState(() => (opts.comingBack && kept?.key === opts.key ? kept : null));
  const [query, setQuery] = useState(() => start?.query ?? opts.askedQuery ?? '');
  // What is in the search field now; the search runs on `query`.
  const [typed, setTyped] = useState(query);
  const [limit, setLimit] = useState(start?.limit ?? pageSize);
  // The query a suggestion ("Filter instead?") was closed for: closed until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const filtered = opts.rowsFor(query);
  // The open row may sit far down (an old expense opened from Activity): whole pages up to it.
  const openAt = opts.openId === null ? -1 : filtered.findIndex((r) => r.id === opts.openId);
  if (openAt >= limit) setLimit(Math.ceil((openAt + 1) / pageSize) * pageSize);

  const setSearch = (next: string) => {
    setQuery(next);
    setTyped(next);
    setLimit(pageSize);
  };
  useEffect(() => {
    if (typed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(typed);
      setLimit(pageSize);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [typed, query, pageSize]);

  const scrollY = useRef(start?.y ?? 0);
  const restored = useRef(false);
  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    listsShown += 1;
    return () => {
      window.removeEventListener('scroll', onScroll);
      listsShown -= 1;
    };
  }, []);
  // Kept as it changes, not only when the list is left: a list drawn again beside a new panel
  // reads it before this one is gone.
  const { key } = opts;
  useEffect(() => {
    kept = { key, y: scrollY.current, limit, query: typed };
    return () => {
      kept = { key, y: scrollY.current, limit, query: typed };
    };
  }, [key, limit, typed]);
  useLayoutEffect(() => {
    if (restored.current || !opts.shown) return;
    restored.current = true;
    if (start !== null && start.y > 0) window.scrollTo(0, start.y);
  }, [opts.shown, start]);

  return {
    query,
    typed,
    setTyped,
    setSearch,
    filtered,
    limit,
    setLimit,
    busy: typed !== query,
    dismissed,
    setDismissed,
  };
}

/** True while a list is on screen (a panel opened from it draws it again). */
export function listOnScreen(): boolean {
  return listsShown > 0;
}

export interface ExpenseRow {
  id: string;
  title: string;
  date: string;
  /** Signed minor units; negative is a refund. */
  amount: number;
  currency: string;
  /** Signed minor units in the group currency. */
  baseAmount: number;
  baseCurrency: string;
  /** A provisional rate from an offline device (D13). */
  provisional: boolean;
  refund: boolean;
  /** The one who paid most first; `payerIds` in the same order. */
  payerNames: string[];
  payerIds: string[];
  categoryId: string;
  /** The parent of a sub-category (D37). */
  categoryParentId: string | null;
  /** Null when the member is not in the split. */
  yourShare: number | null;
  category: CategoryDisplay;
  /** The category tile: tone and line icon (gap 53). */
  tile: CategoryVisual;
  /** The last change waits in the outbox. */
  pending: boolean;
  recurringBillId: string | null;
  /** A run of a varying bill that counts its estimate until the real bill is put in (16 Dec). */
  estimate: boolean;
  /** An item split with a line nobody has: it counts 0 until all are assigned. */
  openReceipt: boolean;
  /** Linked refunds (D39). */
  refunded: 'full' | 'partial' | null;
  /** Receipt lines of an item split (gap 65): all, those you are on, those nobody is on. */
  items: { total: number; mine: number; unassigned: number } | null;
}

/** Lines of an item split: a line you share counts as yours (gap 65). Null for other splits. */
function itemCounts(split: ExpenseRecord['data']['split'], memberId: string): ExpenseRow['items'] {
  if (split.method !== 'item') return null;
  const lines = split.inputs.items;
  return {
    total: lines.length,
    mine: lines.filter((l) => l.assignees.some((a) => a.member_id === memberId)).length,
    unassigned: lines.filter((l) => l.assignees.length === 0).length,
  };
}

/** Payer lines, the largest amount first. Same amount: the order of the saved lines. */
function payersByAmount(payers: ExpenseRecord['data']['payers']): ExpenseRecord['data']['payers'] {
  return payers
    .map((p, index) => ({ p, index }))
    .sort((a, b) => Math.abs(b.p.amount) - Math.abs(a.p.amount) || a.index - b.index)
    .map(({ p }) => p);
}

/** Payer names, the largest amount first. Same amount: the order of the saved lines. */
export function payerNamesOf(
  state: ProjectionState,
  payers: ExpenseRecord['data']['payers'],
): string[] {
  return payersByAmount(payers).map((p) => memberName(state, p.member_id));
}

/** Everyone whose balance the expense moves, its payers and its shares, in group order. */
export function touchedNames(state: ProjectionState, record: ExpenseRecord): string[] {
  const ids = new Set<string>(
    [...record.data.payers, ...record.data.shares]
      .filter((l) => l.amount !== 0)
      .map((l) => l.member_id),
  );
  return Object.keys(state.members)
    .filter((id) => ids.has(id))
    .concat([...ids].filter((id) => !(id in state.members)))
    .map((id) => memberName(state, id));
}

function toRow(state: ProjectionState, record: ExpenseRecord, memberId: string): ExpenseRow {
  const { data } = record;
  const mine = data.shares.find((s) => s.member_id === memberId);
  const baseCurrency = state.group?.data.base_currency ?? data.currency;
  const payers = payersByAmount(data.payers);
  return {
    id: record.id,
    title: data.title,
    date: data.expense_date,
    amount: data.amount,
    currency: data.currency,
    baseAmount: data.base_amount,
    baseCurrency,
    provisional: data.currency !== baseCurrency && data.rate_source === 'provisional',
    refund: data.amount < 0,
    payerNames: payers.map((p) => memberName(state, p.member_id)),
    payerIds: payers.map((p) => p.member_id),
    categoryId: data.category_id,
    categoryParentId: categoryParentId(state, data.category_id),
    category: categoryDisplay(state, data.category_id),
    tile: categoryVisual(state, data.category_id),
    yourShare: mine === undefined || mine.amount === 0 ? null : mine.amount,
    pending: record.lastSeq === null,
    recurringBillId: data.recurring_bill_id,
    estimate: data.estimate === true,
    openReceipt: isOpenReceipt(data.split),
    refunded: refundedKind(state, record.id),
    items: itemCounts(data.split, memberId),
  };
}

/** `full` or `partial` when linked refunds gave money back for the expense, else null. */
function refundedKind(state: ProjectionState, id: string): 'full' | 'partial' | null {
  const kind = refundStatus(state, id)?.kind;
  return kind === 'full' || kind === 'partial' ? kind : null;
}

/** Newest date first. Same date: the later entry (the larger ID) first. */
export function newestFirst(a: ExpenseRecord, b: ExpenseRecord): number {
  const sameDay = a.data.expense_date === b.data.expense_date;
  const bFirst = sameDay ? a.id < b.id : a.data.expense_date < b.data.expense_date;
  return bFirst ? 1 : -1;
}

/** Expenses that are not deleted, newest date first. Same date: the later entry first. */
export function listExpenseRows(state: ProjectionState, memberId: string): ExpenseRow[] {
  return Object.values(state.expenses)
    .filter((e) => !e.deleted)
    .sort(newestFirst)
    .map((e) => toRow(state, e, memberId));
}

export interface CategoryDisplay {
  icon: string;
  /** For a sub-category, its parent and its name ("Utilities › Water", D37). */
  label: string;
  /** The parent of a sub-category, else the category itself. */
  topLabel: string;
  /** '' for a top-level category. */
  subLabel: string;
}

/**
 * Icon and name for a stored category ID: a default category, a custom one, or "Other". Core
 * `resolveCategory`, the same rule as the summary and the budgets. The icon is the category's own.
 */
export function categoryDisplay(
  state: Pick<ProjectionState, 'categories'>,
  id: string,
): CategoryDisplay {
  const info = resolveCategory(state, id);
  if (info.parent === null) {
    return { icon: info.icon, label: info.name, topLabel: info.name, subLabel: '' };
  }
  return {
    icon: info.icon,
    label: t.categories.path(info.parent.name, info.name),
    topLabel: info.parent.name,
    subLabel: info.name,
  };
}

export interface SavedItemList {
  lines: Item[];
  /** Discount, tax, service and tip rows above 0. */
  charges: Item[];
}

/**
 * The saved list of an expense split another way than by items (a scanned receipt split
 * equally); an item split shows its lines through the split.
 */
export function savedItemList(data: ExpenseCreatedPayload): SavedItemList | null {
  if (data.split.method === 'item' || data.items.length === 0) return null;
  return {
    lines: data.items.filter((i) => i.kind === 'item'),
    charges: data.items.filter((i) => i.kind !== 'item'),
  };
}

/** A payment between two members, as a row of the Expenses list (16 Dec pick B). */
export interface PaymentRow {
  id: string;
  date: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  /** Minor units, above 0. */
  amount: number;
  currency: string;
  baseAmount: number;
  baseCurrency: string;
  /** A provisional rate from an offline device (D13). */
  provisional: boolean;
  /** The given member's side, or null when it is between two others. */
  yourSide: 'paid' | 'got' | null;
  pending: boolean;
}

/** Payments that are not deleted, newest date first. Same date: the later entry first. */
export function listPaymentRows(state: ProjectionState, memberId: string): PaymentRow[] {
  const baseCurrency = state.group?.data.base_currency ?? 'GBP';
  return Object.values(state.settlements)
    .filter((s) => !s.deleted)
    .sort(
      (a, b) => b.data.settled_date.localeCompare(a.data.settled_date) || b.id.localeCompare(a.id),
    )
    .map(({ id, data, lastSeq }) => ({
      id,
      date: data.settled_date,
      fromId: data.from_member_id,
      toId: data.to_member_id,
      fromName: memberName(state, data.from_member_id),
      toName: memberName(state, data.to_member_id),
      amount: data.amount,
      currency: data.currency,
      baseAmount: data.base_amount,
      baseCurrency,
      provisional: data.currency !== baseCurrency && data.rate_source === 'provisional',
      yourSide:
        data.from_member_id === memberId ? 'paid' : data.to_member_id === memberId ? 'got' : null,
      pending: lastSeq === null,
    }));
}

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
