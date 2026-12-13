import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType } from 'react-router-dom';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { ChevronRightIcon, CloseIcon } from '../../components/icons';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { formatAmount, formatWithBase, sharesSymbol } from '../../features/currency/format';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { memberName } from '../../features/expenses/members';
import { categoryDisplay, listExpenseRows, type ExpenseRow } from '../../features/expenses/view';
import { parseQuery, rowMatcher, searchDocs } from '../../features/expenses/search';
import { assignPath } from '../../features/receipt-assign/constants';
import {
  FILTER_MIN_ROWS,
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
function paidText(names: readonly string[]): string {
  const s = t.expenses.list;
  return names.length === 1 ? s.paidBy(names[0] ?? '') : s.severalPaid(names);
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
  const scrollY = useRef(start?.y ?? 0);
  const restored = useRef(false);

  const today = dateInZone(ctx.timeZone);
  const rows = useMemo(() => listExpenseRows(ctx.state, ctx.memberId), [ctx.state, ctx.memberId]);
  const terms = useMemo(() => parseQuery(filters.query, today), [filters.query, today]);
  const searching = terms.length > 0;
  // Built only while a search runs, and again only when the list changes, not on each key.
  const docs = useMemo(
    () => (searching ? searchDocs(ctx.state, rows) : new Map()),
    [searching, ctx.state, rows],
  );
  const filtered = useMemo(
    () => filterRows(rows, filters, ctx.memberId, rowMatcher(docs, terms)),
    [rows, filters, ctx.memberId, docs, terms],
  );
  const shownCount = Math.min(limit, filtered.length);
  const groups = useMemo(() => groupByMonth(filtered.slice(0, limit), filtered), [filtered, limit]);
  const waiting = rows.filter((r) => r.pending).length;
  const showFilters = rows.length > FILTER_MIN_ROWS;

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
      <PageHeader title={t.screens.expenses.title} />

      {rows.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{s.empty}</p>
          <ChildLink className="button" to="/group/add">
            {s.emptyAction}
          </ChildLink>
        </div>
      ) : (
        <>
          <ChildLink className="button button--block" to="/group/add">
            <span aria-hidden="true">+</span>&nbsp;{s.add}
          </ChildLink>
          {waiting > 0 ? (
            <p className="expense-list__waiting" role="status">
              <WaitIcon />
              {s.waiting(waiting)}
            </p>
          ) : null}
          <SearchBox value={typed} onType={setTyped} onClear={() => setFilter({ query: '' })} />
          {showFilters ? (
            <FilterBar ctx={ctx} rows={rows} filters={filters} onChange={setFilter} />
          ) : null}
          <MatchStatus
            filters={filters}
            filtered={filtered}
            currency={ctx.currency}
            onClear={setFilter}
          />
          {filtered.length === 0 ? null : (
            <MonthGroups
              groups={groups}
              currency={ctx.currency}
              today={today}
              // A filter or search skips days on purpose, so the gap marker would only add noise.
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

/** The search field, with a clear button and one short hint. */
function SearchBox(props: { value: string; onType: (v: string) => void; onClear: () => void }) {
  const s = t.expenses.list;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="expense-search" role="search">
      <label className="sr-only" htmlFor={id}>
        {s.search}
      </label>
      <div className="expense-search__field">
        <input
          ref={input}
          id={id}
          type="search"
          className="input expense-search__input"
          placeholder={s.searchHint}
          autoComplete="off"
          enterKeyHint="search"
          aria-describedby={`${id}-hint`}
          value={props.value}
          onChange={(e) => props.onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
        {props.value === '' ? null : (
          <button
            type="button"
            className="icon-button expense-search__clear"
            aria-label={s.clearSearch}
            onClick={() => {
              props.onClear();
              input.current?.focus();
            }}
          >
            <CloseIcon className="icon" />
          </button>
        )}
      </div>
      <p className="field__hint expense-search__hint" id={`${id}-hint`}>
        {s.searchExamples}
      </p>
    </div>
  );
}

function FilterBar(props: {
  ctx: ExpenseScreenContext;
  rows: readonly ExpenseRow[];
  filters: ListFilters;
  onChange: (patch: Partial<ListFilters>) => void;
}) {
  const s = t.expenses.list;
  const { filters, onChange } = props;
  // Only the categories and payers that occur, so every choice finds something. The parent of a
  // sub-category is a choice too, and finds all of its sub-categories (D37).
  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of props.rows) {
      if (!seen.has(r.categoryId)) seen.set(r.categoryId, `${r.category.icon} ${r.category.label}`);
      const parent = r.categoryParentId;
      if (parent !== null && !seen.has(parent)) {
        const c = categoryDisplay(props.ctx.state, parent);
        seen.set(parent, `${c.icon} ${c.label}`);
      }
    }
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [props.rows, props.ctx.state]);
  const payers = useMemo(() => {
    const ids = new Set<string>();
    for (const r of props.rows) for (const id of r.payerIds) ids.add(id);
    return [...ids]
      .map((id) => [id, memberName(props.ctx.state, id)] as const)
      .sort((a, b) => a[1].localeCompare(b[1]));
  }, [props.rows, props.ctx.state]);

  return (
    <div className="expense-filters" role="group" aria-label={s.filtersLabel}>
      <div className="expense-filters__chips">
        <button
          type="button"
          className="chip"
          aria-pressed={filters.mine}
          onClick={() => onChange({ mine: !filters.mine })}
        >
          {s.mine}
        </button>
        <select
          className="expense-filters__select"
          aria-label={s.categoryFilter}
          value={filters.category}
          onChange={(e) => onChange({ category: e.target.value })}
        >
          <option value="">{s.allCategories}</option>
          {categories.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="expense-filters__select"
          aria-label={s.payerFilter}
          value={filters.payer}
          onChange={(e) => onChange({ payer: e.target.value })}
        >
          <option value="">{s.anyPayer}</option>
          {payers.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
    </div>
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
      <span className="expense-row__main" aria-hidden="true">
        <span className="expense-row__head">
          <span className="expense-row__title">{row.title}</span>
          <RowBadges row={row} />
        </span>
        <span className="expense-row__meta">
          {row.category.icon} {row.category.label} · {paidText(row.payerNames)}
        </span>
      </span>
      <RowMoney row={row} />
      <ChevronRightIcon className="icon row-chevron expense-row__chevron" />
    </Link>
  );
}

/** The link's label: the title, amount and date, then each badge in words. */
function rowLabel(row: ExpenseRow, both: string, date: string): string {
  return [
    t.expenses.list.openLabel(row.title, both, date),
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

/** The amount, the group currency amount when foreign, and your share. */
function RowMoney({ row }: { row: ExpenseRow }) {
  const s = t.expenses.list;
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
      <span className="expense-row__share">
        {row.yourShare === null
          ? s.notInSplit
          : s.yourShare(formatAmount(row.yourShare, row.currency))}
      </span>
    </span>
  );
}

interface MatchStatusProps {
  filters: ListFilters;
  filtered: readonly ExpenseRow[];
  currency: string;
  onClear: (patch: Partial<ListFilters>) => void;
}

/**
 * One polite status line: the count and total while filtered, or that nothing matches with a
 * button that clears the search or the filters.
 */
function MatchStatus({ filters, filtered, currency, onClear }: MatchStatusProps) {
  const s = t.expenses.list;
  if (filtered.length > 0) {
    return (
      <div>
        <p className="expense-list__count" role="status">
          {filtersActive(filters)
            ? s.resultLine(filtered.length, formatAmount(rowsTotal(filtered), currency))
            : ''}
        </p>
      </div>
    );
  }
  const query = filters.query.trim();
  const searched = query !== '';
  return (
    <div className="empty-state">
      <p className="empty-state__title" role="status">
        {searched ? s.noSearchMatches(query) : s.noMatches}
      </p>
      <button
        type="button"
        className="button button--secondary"
        onClick={() => onClear(searched ? { query: '' } : NO_FILTERS)}
      >
        {searched ? s.clearSearch : s.clearFilters}
      </button>
    </div>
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
