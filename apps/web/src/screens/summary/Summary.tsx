import { useMemo, useState } from 'react';
import { summarize } from '@balance/core';
import { wholeMonthOf } from '../../features/budget/month';
import { useGroupState } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import { formatAmount } from '../../features/settlements/money';
import { DEFAULT_RANGE_KEY, isBackwards, rangeFor, type RangeKey } from '../../features/summary';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { PeriodControl } from '../../components/PeriodControl';
import { BudgetSection } from './BudgetSection';
import { CategoryChart } from './CategoryChart';
import { DayHeat } from './DayHeat';
import { MemberTable } from './MemberTable';
import { MonthChart } from './MonthChart';
import '../../styles/summary.css';

type GroupState = NonNullable<ReturnType<typeof useGroupState>>;

/** Summaries tab (F15, D23): spending by category, month, and member. Computed on the device. */
export function Summary() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const state = useGroupState(groupId);
  const s = t.summary;
  const [key, setKey] = useState<RangeKey>(DEFAULT_RANGE_KEY);
  const [custom, setCustom] = useState({ from: '', to: '' });

  const today = state ? todayOf(state) : '';
  const range = useMemo(() => rangeFor(key, today, custom), [key, today, custom]);
  const backwards = isBackwards(range);
  const result = useMemo(
    () => (state && !backwards ? summarize(state, range) : null),
    [state, range, backwards],
  );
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
      <PageHeader title={t.screens.summaries.title} />
      <PeriodControl value={key} label={s.rangeLabel} onChange={setKey} />
      {key === 'custom' ? (
        <CustomRange value={custom} backwards={backwards} onChange={setCustom} />
      ) : null}
      {backwards ? (
        <p role="alert" className="field__error">
          {s.customBackwards}
        </p>
      ) : null}

      {!state ? (
        <p role="status" className="field__hint">
          {s.loading}
        </p>
      ) : null}

      {result && result.count === 0 ? <EmptyRange rangeKey={key} onRange={setKey} /> : null}
      {result && result.count === 0 ? budget : null}

      {result && result.count > 0 ? (
        <>
          <TotalSection result={result} state={state} />
          <section aria-labelledby="summary-day" className="summary__section">
            <h2 id="summary-day">{s.byDay}</h2>
            <DayHeat byDay={result.byDay} range={range} currency={result.currency} />
          </section>
          <section aria-labelledby="summary-category" className="summary__section">
            <h2 id="summary-category">{s.byCategory}</h2>
            <CategoryChart
              rows={result.byCategory}
              total={result.total}
              currency={result.currency}
            />
          </section>
          <section aria-labelledby="summary-month" className="summary__section">
            <h2 id="summary-month">{s.byMonth}</h2>
            <MonthChart months={result.byMonth} currency={result.currency} />
          </section>
          <section aria-labelledby="summary-member" className="summary__section">
            <h2 id="summary-member">{s.byMember}</h2>
            <MemberTable rows={result.byMember} currency={result.currency} />
          </section>
          {budget}
        </>
      ) : null}
    </section>
  );
}

interface CustomRangeProps {
  value: { from: string; to: string };
  backwards: boolean;
  onChange: (value: { from: string; to: string }) => void;
}

/** From and To of a custom range. */
function CustomRange({ value, backwards, onChange }: CustomRangeProps) {
  const s = t.summary;
  return (
    <div className="summary__custom">
      <label className="field">
        <span className="field__label">{s.customFrom}</span>
        <input
          className="input"
          type="date"
          value={value.from}
          aria-invalid={backwards}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
        />
      </label>
      <label className="field">
        <span className="field__label">{s.customTo}</span>
        <input
          className="input"
          type="date"
          value={value.to}
          aria-invalid={backwards}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
        />
      </label>
    </div>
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
        <button type="button" className="button" onClick={() => onRange('lastMonth')}>
          {s.emptyPreviousMonth}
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

/** The total, the count, and a note when some expenses were in another currency. */
function TotalSection({ result, state }: { result: Result; state: GroupState | undefined }) {
  const s = t.summary;
  const mixed =
    state !== undefined &&
    Object.values(state.expenses).some((x) => !x.deleted && x.data.currency !== result.currency);
  return (
    <div className="summary__section">
      <p className="summary__total">{formatAmount(result.total, result.currency)}</p>
      <p className="summary__meta">
        {s.totalLine}, {s.expenseCount(result.count)}
      </p>
      {mixed ? <p className="summary__meta">{t.currency.summaryNote(result.currency)}</p> : null}
    </div>
  );
}
