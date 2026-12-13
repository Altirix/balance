import { useMemo, useState, type ReactNode } from 'react';
import { summarize, type SummaryRange } from '@balance/core';
import { wholeMonthOf } from '../../features/budget/month';
import { useGroupState } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import { formatAmount } from '../../features/settlements/money';
import {
  DEFAULT_RANGE_KEY,
  formatMonthName,
  rangeFor,
  rangeOfMonth,
  type RangeKey,
} from '../../features/summary';
import {
  type BudgetScope,
  categoryRows,
  groupBudgetRow,
  monthBars,
  periodLabel,
  spanLine,
} from '../../features/summary/view';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { ScreenBar } from '../../components/HeaderSlot';
import { PeriodControl } from '../../components/PeriodControl';
import { ChevronLeftIcon } from '../../components/icons';
import { BudgetSection } from './BudgetSection';
import { CategoryBars } from './CategoryBars';
import { DayHeat } from './DayHeat';
import { MemberRows } from './MemberRows';
import { MonthBars } from './MonthBars';
import '../../styles/summary.css';

type GroupState = NonNullable<ReturnType<typeof useGroupState>>;

/**
 * The periods the Summary offers (gap 82): other months are reached from This year. Custom joins
 * once its board (SummaryCustom) is approved.
 */
const SUMMARY_KEYS: readonly RangeKey[] = ['thisMonth', 'thisYear', 'all'];

/**
 * Summary tab (F15, D23; boards Summaries, SummaryYear, SummaryScrolled): the group and the
 * period in the header, the period control, the total spent together, then white cards: By day
 * (a month) or By month (a year or all time), By category and By member. Computed on the device.
 */
export function Summary() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const state = useGroupState(groupId);
  const s = t.summary;
  const [key, setKey] = useState<RangeKey>(DEFAULT_RANGE_KEY);
  // A month opened from By month (gap 86): no period is chosen while it shows.
  const [opened, setOpened] = useState<string | null>(null);
  const pick = (k: RangeKey) => {
    setOpened(null);
    setKey(k);
  };

  const today = state ? todayOf(state) : '';
  const range = useMemo(
    () => (opened === null ? rangeFor(key, today, { from: '', to: '' }) : rangeOfMonth(opened)),
    [key, today, opened],
  );
  // An opened month reads like a month; budgets show only on the current one.
  const viewKey: RangeKey = opened === null ? key : 'thisMonth';
  const budgetScope = scopeOf(viewKey, range, today);
  const result = useMemo(() => (state ? summarize(state, range) : null), [state, range]);
  const memberId = session.status === 'ready' ? session.memberId : '';
  const month = wholeMonthOf(range) === null ? null : result;
  const budget =
    state && state.group && groupId !== undefined ? (
      <BudgetSection
        state={state}
        who={{ groupId, memberId }}
        currency={state.group.data.base_currency}
        month={month}
      />
    ) : null;

  return (
    <section aria-labelledby="screen-title" className="summary">
      <ScreenBar>
        <p className="app-brand">
          <span className="group-dot" aria-hidden="true" />
          <span className="app-brand__name">{state?.group?.data.name}</span>
        </p>
        <p className="summary__period">{periodLabel(viewKey, range)}</p>
      </ScreenBar>
      <h1 id="screen-title" className="sr-only">
        {t.screens.summaries.title}
      </h1>
      <PeriodControl
        value={opened === null ? key : null}
        label={s.rangeLabel}
        onChange={pick}
        keys={SUMMARY_KEYS}
      />
      {opened === null ? null : (
        <button type="button" className="summary__back" onClick={() => setOpened(null)}>
          <ChevronLeftIcon className="icon" />
          {s.backTo(periodLabel(key, rangeFor(key, today, { from: '', to: '' })))}
        </button>
      )}

      {!state ? (
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      ) : null}

      {result && result.count === 0 ? <EmptyRange rangeKey={viewKey} onRange={pick} /> : null}
      {result && result.count === 0 ? budget : null}

      {state && result && result.count > 0 ? (
        <>
          <TotalSection result={result} state={state} rangeKey={viewKey} />
          <Cards
            result={result}
            state={state}
            rangeKey={viewKey}
            range={range}
            today={today}
            budgetScope={budgetScope}
            onOpenMonth={setOpened}
          />
          {budget}
        </>
      ) : null}
    </section>
  );
}

/**
 * Budgets are monthly (user, 13 Dec): a month shows them ("this month", or "in May" for another
 * month), This year at 12 × monthly ("a year"), All time none.
 */
function scopeOf(key: RangeKey, range: SummaryRange, today: string): BudgetScope | null {
  const b = t.summary.budget;
  if (key === 'thisYear') return { period: b.aYear, months: 12 };
  if (key !== 'thisMonth' || range.from === null) return null;
  const month = range.from.slice(0, 7);
  if (month === today.slice(0, 7)) return { period: b.thisMonth, months: 1 };
  return { period: b.inMonth(formatMonthName(month)), months: 1 };
}

interface CardsProps {
  result: Result;
  state: GroupState;
  rangeKey: RangeKey;
  range: SummaryRange;
  today: string;
  /** The budgets that apply to the shown period, null for none. */
  budgetScope: BudgetScope | null;
  onOpenMonth: (month: string) => void;
}

/** The white cards: By day or By month, By category, By member. */
function Cards({ result, state, rangeKey, range, today, budgetScope, onOpenMonth }: CardsProps) {
  const s = t.summary;
  const wholeYear = rangeKey === 'thisYear' || rangeKey === 'all';
  return (
    <>
      {wholeYear ? (
        <Card id="summary-month" title={s.byMonth}>
          <MonthBars
            model={monthBars(result.byMonth, range, today, result.currency)}
            onOpen={onOpenMonth}
          />
        </Card>
      ) : (
        <Card id="summary-day" title={s.byDay}>
          <DayHeat byDay={result.byDay} range={range} currency={result.currency} today={today} />
        </Card>
      )}
      <Card id="summary-category" title={s.byCategory}>
        <CategoryBars
          rows={categoryRows(state, result, budgetScope, wholeYear)}
          group={groupBudgetRow(state, result, budgetScope, wholeYear)}
        />
      </Card>
      <Card id="summary-member" title={s.byMember}>
        <MemberRows rows={result.byMember} currency={result.currency} />
      </Card>
    </>
  );
}

/** A white card with its title in the accent mono (board Summaries). */
function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="summary-card">
      <h2 id={id} className="summary-card__title">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Nothing in the range: offer last month (from this month) or everything. */
function EmptyRange({
  rangeKey,
  onRange,
}: {
  rangeKey: RangeKey;
  onRange: (key: RangeKey) => void;
}) {
  const s = t.summary;
  return (
    <div className="empty-state">
      <p className="empty-state__title">{s.emptyTitle}</p>
      {rangeKey === 'thisMonth' ? (
        <button type="button" className="button" onClick={() => onRange('thisYear')}>
          {s.emptyThisYear}
        </button>
      ) : rangeKey !== 'all' ? (
        <button type="button" className="button" onClick={() => onRange('all')}>
          {s.emptyAll}
        </button>
      ) : null}
    </div>
  );
}

type Result = ReturnType<typeof summarize>;

/** "Spent together", the total, and "23 expenses over 9 days, €72 a day". */
function TotalSection({
  result,
  state,
  rangeKey,
}: {
  result: Result;
  state: GroupState;
  rangeKey: RangeKey;
}) {
  const s = t.summary;
  const mixed = Object.values(state.expenses).some(
    (x) => !x.deleted && x.data.currency !== result.currency,
  );
  const span = spanLine(result, rangeKey);
  return (
    <div className="summary__hero">
      <p className="summary__eyebrow">{s.spentTogether}</p>
      <p className="summary__total">{formatAmount(result.total, result.currency)}</p>
      <p className="summary__span">
        {span.text}
        {span.perDay === null ? null : (
          <>
            {', '}
            <em className="summary__per-day">{span.perDay}</em> {s.aDay}
          </>
        )}
      </p>
      {mixed ? <p className="summary__span">{t.currency.summaryNote(result.currency)}</p> : null}
    </div>
  );
}
