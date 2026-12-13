import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { PlusIcon } from '../../components/icons';
import { CategoryTile } from '../../components/CategoryTile';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { formatAmount, formatWithBase, sharesSymbol } from '../../features/currency/format';
import { ProvisionalMark } from '../../components/ProvisionalMark';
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
import { rowsFor, useQueryDocs } from './useQueryDocs';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  NO_FILTERS,
  PAGE_SIZE,
  SEARCH_DELAY_MS,
  filterRows,
  filtersActive,
  dayLabel,
  groupByMonth,
  monthLabel,
  recalledList,
  rememberList,
  rowsTotal,
  type ListFilters,
} from './list-model';

/** "Paid by Ben" for one payer, "Ana and Ben paid" for several. */
/** "Marta paid", "Marta and Ines paid" (board Expenses). */
function paidText(names: readonly string[]): string {
  return t.expenses.list.severalPaid(names);
}

/** The row's second line: who paid, then your share (board Expenses). */
function rowMeta(row: ExpenseRow): string {
  const s = t.expenses.list;
  const share =
    row.yourShare === null
      ? s.rowNotInSplit
      : s.rowShare(formatAmount(row.yourShare, row.currency));
  return `${paidText(row.payerNames)} · ${share}`;
}

/** Expenses tab: newest first by month, then by day, with search, and filters once the list is long. */
export function Expenses() {
  const ctx = useExpenseScreenContext();

  // The heading shows at once. The list follows when the device database answers.
  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.screens.expenses.title} />
      </section>
    );
  }
  return <ExpensesBody ctx={ctx} />;
}

function ExpensesBody({ ctx }: { ctx: ExpenseScreenContext }) {
  const s = t.expenses.list;
  const location = useLocation();
  const navType = useNavigationType();
  const comingBack =
    navType === 'POP' || (location.state as { restoreList?: boolean } | null)?.restoreList === true;
  // Read once: the place Back returns to. A fresh visit starts at the top with no filters.
  const [start] = useState(() => (comingBack ? recalledList(ctx.groupId) : null));
  const [filters, setFilters] = useState<ListFilters>(start?.filters ?? NO_FILTERS);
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
    // docsOf follows `rows`.
    [rows, parsed],
  );
  const shownCount = Math.min(limit, filtered.length);
  const groups = useMemo(() => groupByMonth(filtered.slice(0, limit), filtered), [filtered, limit]);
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
      <PageHeader
        title={t.screens.expenses.title}
        action={rows.length === 0 ? undefined : <AddLink />}
      />

      {rows.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{s.empty}</p>
          <ChildLink className="button" to="/group/add">
            {s.emptyAction}
          </ChildLink>
        </div>
      ) : (
        <>
          {waiting > 0 ? (
            <p className="expense-list__waiting" role="status">
              <WaitIcon />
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
            <MonthGroups
              groups={groups}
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

/** The round + in the header pill (board Expenses). */
function AddLink() {
  return (
    <ChildLink className="screen-bar__add" to="/group/add" aria-label={t.expenses.list.add}>
      <PlusIcon className="icon" />
    </ChildLink>
  );
}

/** Small up arrow: a change that waits to be sent. Decorative, the words sit beside it or in the link name. */
function WaitIcon() {
  return (
    <svg className="expense-row__wait" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExpenseListRow({ row, today }: { row: ExpenseRow; today: string }) {
  const both = formatWithBase(row.amount, row.currency, row.baseAmount, row.baseCurrency);
  const date = formatShortDate(row.date, today);
  const label = rowLabel(row, both, date);
  return (
    <Link
      className="expense-row"
      to={row.openReceipt ? assignPath(row.id) : `/expenses/${row.id}`}
      aria-label={label}
    >
      <CategoryTile visual={row.tile} />
      <span className="expense-row__main" aria-hidden="true">
        <span className="expense-row__head">
          <span className="expense-row__title">{row.title}</span>
          <RowBadges row={row} />
        </span>
        <span className="expense-row__meta">{rowMeta(row)}</span>
      </span>
      <RowMoney row={row} />
    </Link>
  );
}

/** The link's label: the title, amount and date, then each badge in words. */
function rowLabel(row: ExpenseRow, both: string, date: string): string {
  return [
    t.expenses.list.rowLabel(row.title, both, paidText(row.payerNames), date),
    row.openReceipt ? t.receipt.openBadge : null,
    row.refunded === 'full' ? t.refunds.tagFull : null,
    row.refunded === 'partial' ? t.refunds.tagPartial : null,
    row.recurringBillId !== null ? t.recurring.mark : null,
    row.provisional ? t.currency.rate.provisionalLabel : null,
    row.pending ? t.expenses.common.pendingBadge : null,
  ]
    .filter((x) => x !== null)
    .join(', ');
}

function RowBadges({ row }: { row: ExpenseRow }) {
  return (
    <>
      {row.refund ? <span className="badge">{t.expenses.common.refundBadge}</span> : null}
      {row.refunded !== null ? (
        <span className="badge">
          {row.refunded === 'full' ? t.refunds.tagFull : t.refunds.tagPartial}
        </span>
      ) : null}
      {row.openReceipt ? (
        <span className="badge receipt-open-badge">{t.receipt.openBadge}</span>
      ) : null}
      {row.recurringBillId !== null ? <span className="badge">{t.recurring.mark}</span> : null}
      {row.provisional ? <ProvisionalMark /> : null}
      {row.pending ? <WaitIcon /> : null}
    </>
  );
}

/** The amount, and the group currency amount when foreign. */
function RowMoney({ row }: { row: ExpenseRow }) {
  return (
    <span className="expense-row__money" aria-hidden="true">
      <span className="expense-row__amount">{formatAmount(row.amount, row.currency)}</span>
      {row.currency !== row.baseCurrency ? (
        <span className="expense-row__base">
          {formatAmount(row.baseAmount, row.baseCurrency, {
            withCode: sharesSymbol(row.currency, row.baseCurrency),
          })}
        </span>
      ) : null}
    </span>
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

type MonthGroup = ReturnType<typeof groupByMonth>[number];

interface MonthGroupsProps {
  groups: readonly MonthGroup[];
  currency: string;
  today: string;
  /** Show the gap marker between days that are not next to each other. */
  gaps: boolean;
  shownCount: number;
  total: number;
  onMore: () => void;
}

/** The rows by month and day, each with its total, then "Show more". */
function MonthGroups({
  groups,
  currency,
  today,
  gaps,
  shownCount,
  total,
  onMore,
}: MonthGroupsProps) {
  return (
    <>
      {groups.map((g) => (
        <div className="expense-month" key={g.key}>
          <h2 className="expense-month__head" id={`expense-month-${g.key}`}>
            <span>{monthLabel(g.key)}</span>
            <span className="expense-month__total">{formatAmount(g.total, currency)}</span>
          </h2>
          {g.days.map((d) => (
            <DayBlock
              key={d.date}
              day={d}
              currency={currency}
              today={today}
              gap={gaps && d.gapBefore}
            />
          ))}
        </div>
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
  day: MonthGroup['days'][number];
  currency: string;
  today: string;
  gap: boolean;
}

/** One day: the gap marker when days were skipped, the purple day head with its total, the rows. */
function DayBlock({ day, currency, today, gap }: DayBlockProps) {
  return (
    <div className="expense-day">
      {gap ? <DayGap /> : null}
      <h3 className="day-head expense-day__head" id={`expense-day-${day.date}`}>
        <span>{dayLabel(day.date)}</span>
        <span className="day-head__total">{formatAmount(day.total, currency)}</span>
      </h3>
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
