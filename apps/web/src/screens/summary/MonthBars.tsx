import { formatMonth } from '../../features/summary';
import type { MonthRow } from '../../features/summary/view';
import { t } from '../../i18n';

interface Props {
  rows: readonly MonthRow[];
  /** Opens a month with spending (gap 86). */
  onOpen: (month: string) => void;
}

/**
 * By month (board SummaryYear): a bar for each month and its amount, or "–" for none. A month
 * with spending is a button that opens its days. The bar only draws the amount beside it.
 */
export function MonthBars({ rows, onOpen }: Props) {
  return (
    <>
      <ul className="month-bars">
        {rows.map((row) => {
          const parts = (
            <>
              <span className="month-bars__label">{row.label}</span>
              <meter
                className="month-bars__meter"
                min={0}
                max={100}
                value={row.bar}
                aria-hidden="true"
              />
              <span className="month-bars__amount">{row.amount ?? '–'}</span>
            </>
          );
          return (
            <li key={row.month}>
              {row.amount === null ? (
                <p className="month-bars__row">{parts}</p>
              ) : (
                <button
                  type="button"
                  className="month-bars__row month-bars__row--button"
                  aria-label={t.summary.openMonth(formatMonth(row.month), row.amount)}
                  onClick={() => onOpen(row.month)}
                >
                  {parts}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="summary-card__hint">{t.summary.monthHint}</p>
    </>
  );
}
