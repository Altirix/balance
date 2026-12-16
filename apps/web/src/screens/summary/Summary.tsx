import { useMemo, useState } from 'react';
import { summarize } from '@balance/core';
import { wholeMonthOf } from '../../features/budget/month';
import { useGroupState } from '../../features/expenses/state';
import { todayOf } from '../../features/settlements/actions';
import { formatAmount } from '../../features/settlements/money';
import {
  DEFAULT_RANGE_KEY,
  MAX_MONTH_BARS,
  RANGE_KEYS,
  isBackwards,
  rangeFor,
  type RangeKey,
} from '../../features/summary';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { BudgetSection } from './BudgetSection';
import { CategoryChart } from './CategoryChart';
import { MemberTable } from './MemberTable';
import { MonthChart } from './MonthChart';
import '../../styles/summary.css';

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
      <h1 id="screen-title" className="summary__title">
        {t.screens.summaries.title}
      </h1>
      <div className="summary__ranges" role="group" aria-label={s.rangeLabel}>
        {RANGE_KEYS.map((k) => (
          <button
            key={k}
            type="button"
            className="summary__range"
            aria-pressed={key === k}
            onClick={() => setKey(k)}
          >
            {s.ranges[k]}
          </button>
        ))}
      </div>
      {key === 'custom' ? (
        <div className="summary__custom">
          <label className="field">
            <span className="field__label">{s.customFrom}</span>
            <input
              className="input"
              type="date"
              value={custom.from}
              aria-invalid={backwards}
              onChange={(e) => setCustom({ ...custom, from: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">{s.customTo}</span>
            <input
              className="input"
              type="date"
              value={custom.to}
              aria-invalid={backwards}
              onChange={(e) => setCustom({ ...custom, to: e.target.value })}
            />
          </label>
        </div>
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

      {result && result.count === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{s.emptyTitle}</p>
          {key === 'thisMonth' ? (
            <button type="button" className="button" onClick={() => setKey('lastMonth')}>
              {s.emptyPreviousMonth}
            </button>
          ) : key !== 'all' ? (
            <button type="button" className="button" onClick={() => setKey('all')}>
              {s.emptyAll}
            </button>
          ) : null}
        </div>
      ) : null}
      {result && result.count === 0 ? budget : null}

      {result && result.count > 0 ? (
        <>
          <div className="summary__section">
            <p className="summary__total">{formatAmount(result.total, result.currency)}</p>
            <p className="summary__meta">
              {s.totalLine}, {s.expenseCount(result.count)}
            </p>
            {state &&
            Object.values(state.expenses).some(
              (x) => !x.deleted && x.data.currency !== result.currency,
            ) ? (
              <p className="summary__meta">{t.currency.summaryNote(result.currency)}</p>
            ) : null}
          </div>
          {budget}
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
            <MonthChart months={result.byMonth.slice(-MAX_MONTH_BARS)} currency={result.currency} />
            {result.byMonth.length > MAX_MONTH_BARS ? (
              <p className="summary__meta">
                {s.monthsShown(MAX_MONTH_BARS, result.byMonth.length)}
              </p>
            ) : null}
          </section>
          <section aria-labelledby="summary-member" className="summary__section">
            <h2 id="summary-member">{s.byMember}</h2>
            <MemberTable rows={result.byMember} currency={result.currency} />
          </section>
        </>
      ) : null}
    </section>
  );
}
