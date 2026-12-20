import { formatDayBrief, formatDayLong, formatMonth } from '../../group/format';
import { useMemo, useState } from 'react';
import type { DaySpend, MemberSpend, ProjectionState, SummaryRange } from '@balance/core';
import { Link } from '../../app/router';
import { ChevronLeftIcon, ChevronRightIcon } from '../../components/icons';
import { formatAmount } from '../../components/money';
import { listExpenseRows } from '../../features/expenses/list';
import { daysIn, type MonthBarsModel } from '../../features/summary';
import { todayOf } from '../../group/events';
import { t } from '../../i18n';
import { swapContent } from '../../app/screen-move';
import { MemberAvatar } from '../../components/MemberAvatar';
import { ExpenseListRow } from '../expenses/ExpenseListRow';

const DAY_MS = 86_400_000;

/**
 * By month (boards SummaryYearCompact, SummaryYearExpanded): a bar for each month with spending
 * and its amount; each opens its days. The recent six show first, the older ones behind "Show
 * Jan – Jun ›" (gap 94). The bar only draws the amount beside it.
 */
export function MonthBars({
  model,
  onOpen,
}: {
  model: MonthBarsModel;
  onOpen: (month: string) => void;
}) {
  const s = t.summary;
  const [all, setAll] = useState(false);
  const { recent, older } = model;
  const first = older[0];
  const last = older[older.length - 1];
  return (
    <>
      <ul className="month-bars">
        {(all ? [...older, ...recent] : recent).map((row) => (
          <li key={row.month}>
            <button
              type="button"
              className="month-bars__row month-bars__row--button"
              aria-label={s.openMonth(formatMonth(row.month), row.amount)}
              onClick={() => onOpen(row.month)}
            >
              <span className="month-bars__label">{row.label}</span>
              <meter
                className="month-bars__meter"
                min={0}
                max={100}
                value={row.bar}
                aria-hidden="true"
              />
              <span className="month-bars__amount">{row.amount}</span>
            </button>
          </li>
        ))}
      </ul>
      {first !== undefined && last !== undefined ? (
        <button
          type="button"
          className="summary-card__more"
          aria-expanded={all}
          onClick={() => swapContent(() => setAll(!all))}
        >
          {all ? s.showLess : s.showMonths(first.label, last.label)}
          {all ? <ChevronLeftIcon className="icon" /> : <ChevronRightIcon className="icon" />}
        </button>
      ) : null}
      <p className="summary-card__hint">{s.monthHint}</p>
    </>
  );
}

/**
 * By day of an opened week (board SummaryWeekOpened): a bar for each day and its amount, "–" for
 * none. A day with spending opens its expenses. The bar only draws the amount beside it.
 */
export function WeekBars({
  byDay,
  range,
  currency,
  onOpen,
}: {
  byDay: readonly DaySpend[];
  range: SummaryRange;
  currency: string;
  onOpen: (date: string) => void;
}) {
  const s = t.summary;
  if (range.from === null || range.to === null) return null;
  const totals = new Map(byDay.map((d) => [d.date, d.total]));
  const start = Date.parse(`${range.from}T00:00:00Z`);
  const dates = Array.from({ length: daysIn(range.from, range.to) }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10),
  );
  const largest = Math.max(0, ...dates.map((d) => totals.get(d) ?? 0));
  return (
    <>
      <ul className="month-bars">
        {dates.map((date) => {
          const total = totals.get(date) ?? 0;
          const amount = total > 0 ? formatAmount(total, currency) : null;
          const parts = (
            <>
              <span className="month-bars__label month-bars__label--day">
                {formatDayBrief(date)}
              </span>
              <meter
                className="month-bars__meter"
                min={0}
                max={100}
                value={largest > 0 ? (Math.max(0, total) / largest) * 100 : 0}
                aria-hidden="true"
              />
              <span className="month-bars__amount">{amount ?? '–'}</span>
            </>
          );
          return (
            <li key={date}>
              {amount === null ? (
                <p className="month-bars__row">{parts}</p>
              ) : (
                <button
                  type="button"
                  className="month-bars__row month-bars__row--button"
                  aria-label={s.openDay(formatDayLong(date), amount)}
                  onClick={() => onOpen(date)}
                >
                  {parts}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="summary-card__hint">{s.dayHint}</p>
    </>
  );
}

/**
 * By member (board SummaryScrolled): the member's avatar (in their tone, as on Balances) and name,
 * what they paid, and their share in bold.
 */
export function MemberRows({
  rows,
  currency,
  tones,
}: {
  rows: readonly MemberSpend[];
  currency: string;
  tones: ReadonlyMap<string, number>;
}) {
  const s = t.summary;
  return (
    <table className="member-rows">
      <caption className="sr-only">{s.memberTable}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{t.common.member}</th>
          <th scope="col">{s.columnPaid}</th>
          <th scope="col">{t.common.share}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.memberId}>
            <th scope="row">
              <span className="member-rows__name">
                <MemberAvatar name={row.name} index={tones.get(row.memberId) ?? 0} size="row" />
                {row.name}
              </span>
            </th>
            <td className="text-meta">{s.paid(formatAmount(row.paid, currency))}</td>
            <td className="member-rows__share">{formatAmount(row.share, currency)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The expenses of an opened day (board SummaryDayOpened), as rows of the Expenses list, then "See
 * in Expenses ›", which opens the list searched for that day.
 */
export function DayExpenses({
  state,
  memberId,
  date,
}: {
  state: ProjectionState;
  memberId: string;
  date: string;
}) {
  const today = todayOf(state);
  const rows = useMemo(
    () => listExpenseRows(state, memberId).filter((r) => r.date === date),
    [state, memberId, date],
  );
  return (
    <>
      <ul className="summary-expenses">
        {rows.map((row) => (
          <li key={row.id}>
            <ExpenseListRow row={row} today={today} />
          </li>
        ))}
      </ul>
      <Link className="summary-card__more" to="/expenses" state={{ query: `date:${date}` }}>
        {t.summary.seeInExpenses}
        <ChevronRightIcon className="icon" />
      </Link>
    </>
  );
}
