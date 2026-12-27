import { useLocation, useNavigationType } from '../../app/router';
import { t } from '../../i18n';
import { ChildLink } from '../../components/ChildLink';
import { PlusIcon, ReceiptIcon, SearchIcon } from '../../components/icons';
import { DayList } from '../../components/DayList';
import { useMoreOnScroll } from '../../components/useNearView';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/PageHeader';
import { formatDayHeading } from '../../group/format';
import { formatAmount } from '../../components/money';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import {
  countPayments,
  expenseList,
  groupDays,
  isPayment,
  isUpcomingRow,
  type ListDay,
  type ListEntry,
  openRowId,
  sumOf,
} from '../../features/expenses/list';
import {
  itemWordsOf,
  noResultsText,
  parseSearch,
  suggestFilter,
  type NoResults as NoResultsText,
} from '../../features/expenses/query';
import { listAsk, listOnScreen, PAGE_SIZE, useListModel } from '../../features/day-list';
import { SearchPanel, type SheetKey } from '../search/SearchPanel';
import { expenseDates } from '../../components/form/days';
import { ExpenseListRow, PaymentListRow } from './ExpenseListRow';

/** The filter-row chips of Expenses that open a sheet. */
const EXPENSE_SHEETS: readonly SheetKey[] = ['in', 'paid', 'date'];

/** Router state that a screen sets on its link back to the list, so the list restores its place. */
export const RESTORE_LIST = { restoreList: true } as const;

/** Expenses tab: newest first by day, with search and filters (board Expenses). */
export function Expenses() {
  const ctx = useGroupView();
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

function ExpensesBody({ ctx }: { ctx: GroupView }) {
  const s = t.expenses.list;
  const location = useLocation();
  const asked = listAsk(location.state);
  // Beside or under a panel opened from this list the list is drawn again and keeps its search. A
  // panel opened from another screen (Balances' Recently) starts a fresh list.
  const behindPanel = location.pathname !== '/expenses';
  const popped = useNavigationType() === 'POP';
  const today = ctx.today;
  const openId = openRowId(location.pathname);
  const { rows, payments, ctx: queryCtx, rowsFor } = expenseList(ctx.state, ctx.memberId, today);
  const list = useListModel({
    key: ctx.groupId,
    rowsFor,
    idOf: (row) => row.id,
    comingBack: popped || asked.restore || (behindPanel && listOnScreen(ctx.groupId)),
    askedQuery: asked.query,
    openId,
    shown: rows.length > 0 && !behindPanel,
  });
  const { query, filtered, limit, setSearch, dismissed } = list;
  // More rows load while scrolling, before the button comes into view.
  const { more, ref } = useMoreOnScroll<HTMLButtonElement>(list.setLimit, PAGE_SIZE, limit);
  const counted = filtered.filter((row) => !isUpcomingRow(row, today));
  const days = groupDays(filtered.slice(0, limit), filtered, today);
  // With the "Filter instead?" card shown, an empty list says one quiet line (board SearchBOver).
  const offered = dismissed !== query && suggestFilter(query, queryCtx) !== null;

  const find = itemWordsOf(parseSearch(query, queryCtx)).join(' ');

  if (rows.length === 0 && payments.length === 0) return <NoExpenses />;
  return (
    // Busy while the list still shows the search before the last key press.
    <section aria-labelledby="screen-title" aria-busy={list.busy}>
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
        words={t.search.lists.expenses}
        sheets={EXPENSE_SHEETS}
        days={new Set(expenseDates(ctx.state))}
        state={ctx.state}
        ctx={queryCtx}
        countOf={(q) => rowsFor(q).length}
        value={list.typed}
        onType={list.setTyped}
        onSet={setSearch}
        dismissed={dismissed}
        onDismiss={list.setDismissed}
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
              counted.length - countPayments(counted),
              totalText(sumOf(counted), counted, ctx.currency),
              countPayments(counted),
              filtered.length - counted.length,
            )}
          </p>
          <DayList
            label={s.listLabel}
            idBase="expense-day"
            days={days}
            dayKey={(day) => day.date}
            head={(day) => <DayHead day={day} currency={ctx.currency} today={today} />}
            rowKey={(row) => row.id}
            row={(row) =>
              isPayment(row) ? (
                <PaymentListRow row={row} today={today} open={row.id === openId} />
              ) : (
                <ExpenseListRow
                  row={row}
                  today={today}
                  // Only a row with receipt lines needs the words; the rest are not drawn again.
                  find={row.items === null ? '' : find}
                  open={row.id === openId}
                />
              )
            }
            openKey={openId}
            // A search skips days on purpose, so the gap marker would only add noise.
            gaps={query.trim() === ''}
            more={
              filtered.length > limit
                ? { text: s.showMore(limit, filtered.length), onMore: more, ref }
                : null
            }
          />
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

/** A total, "≈ £341.91" when an estimate run is in it (16 Dec "Varies"). */
function totalText(total: number, rows: readonly ListEntry[], currency: string): string {
  const text = formatAmount(total, currency);
  return rows.some((r) => !isPayment(r) && r.estimate) ? t.expenses.list.rowApprox(text) : text;
}

/** A day head: the day, and its expense total (none on a day of payments only). */
function DayHead({ day, currency, today }: { day: ListDay; currency: string; today: string }) {
  return (
    <>
      <span>
        {day.date > today && day.hasExpense
          ? t.expenses.list.upcomingDay(formatDayHeading(day.date, today))
          : formatDayHeading(day.date, today)}
      </span>
      {day.hasExpense ? (
        <span className="day-head__total">{totalText(day.total, day.all, currency)}</span>
      ) : null}
    </>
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
        <p className="empty-line empty-line--centred">{props.says.text}</p>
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
