import type { DaySpend, SummaryRange } from '@balance/core';
import { formatAmount } from '../../features/settlements/money';
import { daysIn, formatDayBrief, formatDayLong } from '../../features/summary';
import { t } from '../../i18n';

interface Props {
  byDay: readonly DaySpend[];
  range: SummaryRange;
  currency: string;
  /** Opens a day with spending. */
  onOpen: (date: string) => void;
}

const DAY_MS = 86_400_000;

/**
 * By day of an opened week (board SummaryWeekOpened): a bar for each day and its amount, "–" for
 * none. A day with spending opens its expenses. The bar only draws the amount beside it.
 */
export function WeekBars({ byDay, range, currency, onOpen }: Props) {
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
