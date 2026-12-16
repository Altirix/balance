import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigationType } from '../../app/router';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { PlusIcon, ReceiptIcon } from '../../components/icons';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { dateInZone } from '../../group/events';
import { formatAmount } from '../../features/currency/format';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { listExpenseRows, type ExpenseRow } from '../../features/expenses/view';
import {
  noResultsText,
  parseSearch,
  queryContextOf,
  queryMatcher,
  suggestFilter,
} from '../../features/expenses/query';
import { NoResults } from './NoResults';
import { SearchPanel } from './SearchPanel';
import { ExpenseListRow, WaitMark } from './ExpenseListRow';
import { rowsFor, useQueryDocs } from './useQueryDocs';
import {
  NO_FILTERS,
  PAGE_SIZE,
  SEARCH_DELAY_MS,
  filterRows,
  filtersActive,
  dayLabel,
  groupExpenseDays,
  type DayGroup,
  recalledList,
  rememberList,
  rowsTotal,
  type ListFilters,
} from './list-model';
import { EmptyState } from '../../components/EmptyState';

/** Expenses tab: newest first by month, then by day, with search, and filters once the list is long. */
export function Expenses() {
  const ctx = useExpenseScreenContext();

  // The heading shows at once. The list follows when the device database answers.
  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.expenses} />
      </section>
    );
  }
  return <ExpensesBody ctx={ctx} />;
}

/** Summary's "See in Expenses" opens the list searched for one day (gap 95). */
function askedFilters(state: unknown): ListFilters {
  const query = (state as { query?: unknown } | null)?.query;
  return typeof query === 'string' ? { query } : NO_FILTERS;
}

function ExpensesBody({ ctx }: { ctx: ExpenseScreenContext }) {
  const s = t.expenses.list;
  const location = useLocation();
  const navType = useNavigationType();
  const comingBack =
    navType === 'POP' || (location.state as { restoreList?: boolean } | null)?.restoreList === true;
  // Read once: the place Back returns to. A fresh visit starts at the top with no filters.
  const [start] = useState(() => (comingBack ? recalledList(ctx.groupId) : null));
  const [filters, setFilters] = useState(() => start?.filters ?? askedFilters(location.state));
  // What is in the search field now. The search runs on `filters.query`, a moment later.
  const [typed, setTyped] = useState(filters.query);
  const [limit, setLimit] = useState(start?.limit ?? PAGE_SIZE);
  // The query the "Filter instead?" card was closed for: closed until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const scrollY = useRef(start?.y ?? 0);
  const restored = useRef(false);

  const today = dateInZone(ctx.timeZone);
  const rows = useMemo(() => listExpenseRows(ctx.state, ctx.memberId), [ctx.state, ctx.memberId]);
  const queryCtx = useMemo(
    () => queryContextOf(ctx.state, ctx.memberId, today),
    [ctx.state, ctx.memberId, today],
  );
  const parsed = useMemo(() => parseSearch(filters.query, queryCtx), [filters.query, queryCtx]);
  // Search data is built on the first search, and again only when the list changes.
  const docsOf = useQueryDocs(ctx.state, rows);
  const filtered = useMemo(
    () => (parsed.terms.length === 0 ? rows : filterRows(rows, queryMatcher(docsOf(), parsed))),
    [rows, parsed, docsOf],
  );
  const shownCount = Math.min(limit, filtered.length);
  const days = useMemo(
    () => groupExpenseDays(filtered.slice(0, limit), filtered),
    [filtered, limit],
  );
  const waiting = rows.filter((r) => r.pending).length;
  // The "Filter instead?" card shows: an empty list then says one quiet line (board SearchBOver).
  const offered = dismissed !== filters.query && suggestFilter(filters.query, queryCtx) !== null;

  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Keep what Back needs. Cleared when the list is left by anything but a screen that returns.
  useEffect(() => {
    return () => {
      const kept = { ...filters, query: typed };
      rememberList({ groupId: ctx.groupId, y: scrollY.current, limit, filters: kept });
    };
  }, [ctx.groupId, limit, filters, typed]);

  // The search runs a moment after the last key press.
  useEffect(() => {
    if (typed === filters.query) return;
    const timer = window.setTimeout(() => {
      setFilters((f) => ({ ...f, query: typed }));
      setLimit(PAGE_SIZE);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [typed, filters.query]);

  useLayoutEffect(() => {
    if (restored.current || rows.length === 0) return;
    restored.current = true;
    if (start !== null && start.y > 0) window.scrollTo(0, start.y);
  }, [rows.length, start]);

  const setFilter = (patch: Partial<ListFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    if (patch.query !== undefined) setTyped(patch.query);
    setLimit(PAGE_SIZE);
  };
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.expenses} action={rows.length === 0 ? undefined : <AddLink />} />

      {rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptIcon className="icon" />}
          title={s.empty}
          action={
            <ChildLink className="button button--secondary" to="/group/add">
              {s.emptyAction}
            </ChildLink>
          }
        />
      ) : (
        <>
          {waiting > 0 ? (
            <p className="expense-list__waiting" role="status">
              <WaitMark />
              {s.waiting(waiting)}
            </p>
          ) : null}
          <SearchPanel
            state={ctx.state}
            ctx={queryCtx}
            countOf={(q) => rowsFor(rows, docsOf, q, queryCtx).length}
            value={typed}
            onType={setTyped}
            onSet={(query) => setFilter({ query })}
            dismissed={dismissed}
            onDismiss={setDismissed}
          />
          {filtered.length === 0 ? (
            <NoResults
              says={noResultsText(parsed, filters.query, queryCtx)}
              offered={offered}
              onClear={() => setFilter({ query: '' })}
            />
          ) : (
            <MatchStatus filtered={filtered} currency={ctx.currency} />
          )}
          {filtered.length === 0 ? null : (
            <DayList
              days={days}
              currency={ctx.currency}
              today={today}
              // A search skips days on purpose, so the gap marker would only add noise.
              gaps={!filtersActive(filters)}
              shownCount={shownCount}
              total={filtered.length}
              onMore={() => setLimit((n) => n + PAGE_SIZE)}
            />
          )}
        </>
      )}
    </section>
  );
}

/** The round framed + in the header pill (sweep 04, board Expenses). */
function AddLink() {
  return (
    <ChildLink
      className="icon-button icon-button--framed header-add"
      to="/group/add"
      aria-label={t.common.addExpense}
    >
      <PlusIcon className="icon" />
    </ChildLink>
  );
}

interface MatchStatusProps {
  filtered: readonly ExpenseRow[];
  currency: string;
}

/** One polite status line: the count and total of what shows (board Expenses). */
function MatchStatus({ filtered, currency }: MatchStatusProps) {
  return (
    <p className="expense-list__count" role="status">
      {t.expenses.list.resultLine(filtered.length, formatAmount(rowsTotal(filtered), currency))}
    </p>
  );
}

interface DayListProps {
  days: readonly DayGroup[];
  currency: string;
  today: string;
  /** Show the gap marker between days that are not next to each other. */
  gaps: boolean;
  shownCount: number;
  total: number;
  onMore: () => void;
}

/** The rows by day, each day with its total, then "Show more" (board Expenses, gap 61). */
function DayList({ days, currency, today, gaps, shownCount, total, onMore }: DayListProps) {
  return (
    <>
      {days.map((d) => (
        <DayBlock
          key={d.date}
          day={d}
          currency={currency}
          today={today}
          gap={gaps && d.gapBefore}
        />
      ))}
      {total > shownCount ? (
        <button type="button" className="button button--secondary button--block" onClick={onMore}>
          {t.expenses.list.showMore(shownCount, total)}
        </button>
      ) : null}
    </>
  );
}

interface DayBlockProps {
  day: DayGroup;
  currency: string;
  today: string;
  gap: boolean;
}

/** One day: the gap marker when days were skipped, the purple day head with its total, the rows. */
function DayBlock({ day, currency, today, gap }: DayBlockProps) {
  return (
    <div className="expense-day">
      {gap ? <DayGap /> : null}
      <h2 className="day-head expense-day__head" id={`expense-day-${day.date}`}>
        <span>{dayLabel(day.date, today)}</span>
        <span className="day-head__total">{formatAmount(day.total, currency)}</span>
      </h2>
      <ul className="expense-list" aria-labelledby={`expense-day-${day.date}`}>
        {day.rows.map((row) => (
          <li key={row.id}>
            <ExpenseListRow row={row} today={today} />
          </li>
        ))}
      </ul>
    </div>
  );
}
