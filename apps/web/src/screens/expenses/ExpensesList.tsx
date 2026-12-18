import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ProjectionState } from '@balance/core';
import { useLocation, useNavigationType } from '../../app/router';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { PlusIcon, ReceiptIcon, SearchIcon } from '../../components/icons';
import { DayGap } from '../../components/DayGap';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/PageHeader';
import { useMoreOnScroll } from '../../components/useNearView';
import { dateInZone } from '../../group/events';
import { daysBetween, formatDayHeading } from '../../group/format';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import {
  listExpenseRows,
  listPaymentRows,
  type ExpenseRow,
  type PaymentRow,
} from '../../features/expenses/view';
import {
  asksForPayments,
  noResultsText,
  paymentDocOf,
  parseSearch,
  queryContextOf,
  queryDocs,
  queryMatcher,
  suggestFilter,
  type NoResults as NoResultsText,
  type QueryContext,
  type QueryDoc,
} from '../../features/expenses/query';
import { SearchPanel } from './SearchPanel';
import { ExpenseListRow, PaymentListRow } from './ExpenseListRow';
import { bringIntoView, openRowId, reachOpenRow } from './found-row';

/** Rows drawn first, and added each time the list's end nears the screen (or "Show more"). */
export const PAGE_SIZE = 50;
/** Wait after the last key press before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 150;

/** Router state that a screen sets on its link back to the list, so the list restores its place. */
export const RESTORE_LIST = { restoreList: true } as const;

/** What the list keeps while another screen is open, so Back finds it as it was. */
let memory: { groupId: string; y: number; limit: number; query: string } | null = null;

/** How many lists are on screen. Opening a panel draws the list again while the old one is up. */
let listsShown = 0;

/** Expenses tab: newest first by day, with search and filters (board Expenses). */
export function Expenses() {
  const ctx = useExpenseScreenContext();
  // The heading shows at once. The list follows when the device database answers.
  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.expenses} tabBack />
      </section>
    );
  }
  return <ExpensesBody ctx={ctx} />;
}

function ExpensesBody({ ctx }: { ctx: ExpenseScreenContext }) {
  const s = t.expenses.list;
  const location = useLocation();
  const asked = location.state as { restoreList?: boolean; query?: unknown } | null;
  // Beside or under a panel (an expense or payment opened from this list on a wide window) the
  // list is drawn again: it is the same list, so it keeps its search. A panel opened from another
  // screen (Balances' Recently) starts a fresh list: the old search was left behind with the list.
  const behindPanel = location.pathname !== '/expenses';
  const fromList = behindPanel && listsShown > 0;
  const comingBack = useNavigationType() === 'POP' || asked?.restoreList === true || fromList;
  // Read once: Back returns to the same place; Summary's "See in Expenses" asks for a query.
  const [start] = useState(() => (comingBack && memory?.groupId === ctx.groupId ? memory : null));
  const [query, setQuery] = useState(
    () => start?.query ?? (typeof asked?.query === 'string' ? asked.query : ''),
  );
  // What is in the search field now. The search runs on `query`, a moment later.
  const [typed, setTyped] = useState(query);
  const [limit, setLimit] = useState(start?.limit ?? PAGE_SIZE);
  // The query the "Filter instead?" card was closed for: closed until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);

  const today = dateInZone(ctx.timeZone);
  const rows = useMemo(() => listExpenseRows(ctx.state, ctx.memberId), [ctx.state, ctx.memberId]);
  const payments = useMemo(
    () => listPaymentRows(ctx.state, ctx.memberId),
    [ctx.state, ctx.memberId],
  );
  const queryCtx = useMemo(
    () => queryContextOf(ctx.state, ctx.memberId, today),
    [ctx.state, ctx.memberId, today],
  );
  const rowsFor = useRowsFor(ctx.state, rows, payments, queryCtx);
  const filtered = useMemo(() => rowsFor(query), [rowsFor, query]);
  reachOpenRow(openRowId(location.pathname), filtered, { limit, setLimit, step: PAGE_SIZE });
  const days = useMemo(() => groupDays(filtered.slice(0, limit), filtered), [filtered, limit]);
  // With the "Filter instead?" card shown, an empty list says one quiet line (board SearchBOver).
  const offered = dismissed !== query && suggestFilter(query, queryCtx) !== null;
  // More rows load while scrolling, before the button comes into view.
  const more = useMoreOnScroll<HTMLButtonElement>(setLimit, PAGE_SIZE, limit);

  useKeptPlace(ctx.groupId, start, limit, typed, rows.length > 0 && !behindPanel);
  // The search runs a moment after the last key press.
  useEffect(() => {
    if (typed === query) return;
    const timer = window.setTimeout(() => setSearch(typed), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [typed, query]);

  function setSearch(next: string) {
    setQuery(next);
    setTyped(next);
    setLimit(PAGE_SIZE);
  }

  if (rows.length === 0 && payments.length === 0) return <NoExpenses />;
  return (
    // Busy while the list still shows the search before the last key press.
    <section aria-labelledby="screen-title" aria-busy={typed !== query}>
      <PageHeader
        title={t.common.expenses}
        tabBack
        action={
          <ChildLink
            className="icon-button icon-button--framed header-add"
            to="/group/add"
            aria-label={t.common.addExpense}
          >
            <PlusIcon className="icon" />
          </ChildLink>
        }
      />
      <SearchPanel
        state={ctx.state}
        ctx={queryCtx}
        countOf={(q) => rowsFor(q).length}
        value={typed}
        onType={setTyped}
        onSet={setSearch}
        dismissed={dismissed}
        onDismiss={setDismissed}
      />
      {filtered.length === 0 ? (
        <NoResults
          says={noResultsText(parseSearch(query, queryCtx), query, queryCtx)}
          offered={offered}
          onClear={() => setSearch('')}
        />
      ) : (
        <>
          <p className="expense-list__count" role="status">
            {s.resultLine(
              filtered.length - countPayments(filtered),
              totalText(sumOf(filtered), filtered, ctx.currency),
              countPayments(filtered),
            )}
          </p>
          {days.map((day) => (
            <DayBlock
              key={day.date}
              day={day}
              currency={ctx.currency}
              today={today}
              // A search skips days on purpose, so the gap marker would only add noise.
              gap={query.trim() === '' && day.gapBefore}
            />
          ))}
          {filtered.length > limit ? (
            <button
              ref={more.ref}
              type="button"
              className="button button--secondary button--block"
              onClick={more.more}
            >
              {s.showMore(limit, filtered.length)}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The list of a group with no expenses or payments yet. */
function NoExpenses() {
  const s = t.expenses.list;
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.expenses} tabBack />
      <EmptyState
        icon={<ReceiptIcon className="icon" />}
        title={s.empty}
        action={
          <ChildLink className="button button--secondary" to="/group/add">
            {s.emptyAction}
          </ChildLink>
        }
      />
    </section>
  );
}

/**
 * Back finds the list where it was left: the scroll place, how many rows show, and the search.
 * The place is restored once, when the rows first show.
 */
function useKeptPlace(
  groupId: string,
  start: typeof memory,
  limit: number,
  typed: string,
  shown: boolean,
) {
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
  // Keep what Back needs. Kept as it changes, not only when the list is left: opening a panel
  // draws the list again before this one is gone, and the new one reads it straight away.
  useEffect(() => {
    memory = { groupId, y: scrollY.current, limit, query: typed };
    return () => {
      memory = { groupId, y: scrollY.current, limit, query: typed };
    };
  }, [groupId, limit, typed]);
  useLayoutEffect(() => {
    if (restored.current || !shown) return;
    restored.current = true;
    if (start !== null && start.y > 0) window.scrollTo(0, start.y);
  }, [shown, start]);
}

/**
 * The rows a query shows. With no search, payments sit between the expenses (16 Dec pick B). A
 * search looks at expenses only, unless it asks for `is:payment`: then payments join it. The
 * search data of every row is built on the first search, and again only when the lists change.
 */
function useRowsFor(
  state: ProjectionState,
  rows: readonly ExpenseRow[],
  payments: readonly PaymentRow[],
  ctx: QueryContext,
) {
  const built = useRef<{
    rows: readonly ExpenseRow[];
    payments: readonly PaymentRow[];
    docs: ReadonlyMap<string, QueryDoc>;
  }>(null);
  return useCallback(
    (query: string): readonly ListEntry[] => {
      const parsed = parseSearch(query, ctx);
      if (parsed.terms.length === 0) return mergeEntries(rows, payments);
      if (built.current?.rows !== rows || built.current.payments !== payments) {
        const docs = queryDocs(state, rows);
        for (const p of payments) docs.set(p.id, paymentDocOf(p));
        built.current = { rows, payments, docs };
      }
      const entries = asksForPayments(parsed) ? mergeEntries(rows, payments) : rows;
      return entries.filter(queryMatcher(built.current.docs, parsed));
    },
    [state, rows, payments, ctx],
  );
}

/** One row of the list: an expense, or a payment between two members. */
type ListEntry = ExpenseRow | PaymentRow;

const isPayment = (entry: ListEntry): entry is PaymentRow => 'yourSide' in entry;

const countPayments = (entries: readonly ListEntry[]) => entries.filter(isPayment).length;

/** Sum of the expenses' group-currency amounts: refunds count as negative, payments not at all. */
const sumOf = (entries: readonly ListEntry[]) =>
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

/** A total, "≈ £341.91" when an estimate run is in it (16 Dec "Varies"). */
function totalText(total: number, rows: readonly ListEntry[], currency: string): string {
  const text = formatAmount(total, currency);
  return rows.some((r) => !isPayment(r) && r.estimate) ? t.expenses.list.rowApprox(text) : text;
}

interface Day {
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
export function groupDays(shown: readonly ListEntry[], all: readonly ListEntry[]): Day[] {
  const byDate = new Map<string, ListEntry[]>();
  for (const r of all) {
    const ofDay = byDate.get(r.date);
    if (ofDay === undefined) byDate.set(r.date, [r]);
    else ofDay.push(r);
  }
  const days: Day[] = [];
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

/** One day: the gap marker, the purple day head with its total, then the rows. */
function DayBlock({
  day,
  currency,
  today,
  gap,
}: {
  day: Day;
  currency: string;
  today: string;
  gap: boolean;
}) {
  const openId = openRowId(useLocation().pathname);
  const id = `expense-day-${day.date}`;
  return (
    <div className="expense-day">
      {gap ? <DayGap /> : null}
      <h2 className="day-head expense-day__head" id={id}>
        <span>{formatDayHeading(day.date, today)}</span>
        {day.hasExpense ? (
          <span className="day-head__total">{totalText(day.total, day.all, currency)}</span>
        ) : null}
      </h2>
      <ul className="expense-list" aria-labelledby={id}>
        {day.rows.map((row) => (
          <li key={row.id} ref={row.id === openId ? bringIntoView : undefined}>
            {isPayment(row) ? (
              <PaymentListRow row={row} today={today} open={row.id === openId} />
            ) : (
              <ExpenseListRow row={row} today={today} open={row.id === openId} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The list when nothing matches (boards ExpensesNoResults, ExpensesSearchMistakes): what the
 * search looked for or what is wrong, and Clear. Under the "Filter instead?" card, one quiet line
 * (board SearchBOver).
 */
function NoResults(props: { says: NoResultsText; offered: boolean; onClear: () => void }) {
  const e = t.search.empty;
  if (props.offered && props.says.kind === 'text') {
    return (
      <>
        <p className="expense-list__count" role="status">
          {t.expenses.list.resultCount(0)}
        </p>
        <p className="expense-empty__line">{props.says.text}</p>
      </>
    );
  }
  return (
    <EmptyState
      icon={<SearchIcon className="icon" />}
      title={e.title}
      text={props.says.text}
      action={
        <button type="button" className="button button--secondary" onClick={props.onClear}>
          {e.clear}
        </button>
      }
    />
  );
}
