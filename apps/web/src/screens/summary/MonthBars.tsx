import { useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '../../components/icons';
import { formatMonth } from '../../features/summary';
import type { MonthBarsModel, MonthRow } from '../../features/summary/view';
import { t } from '../../i18n';

interface Props {
  model: MonthBarsModel;
  /** Opens a month (gap 86). */
  onOpen: (month: string) => void;
}

/**
 * By month (boards SummaryYearCompact, SummaryYearExpanded): a bar for each month with spending
 * and its amount; each opens its days. The recent six show first, the older ones behind "Show
 * Jan – Jun ›" (gap 94). The bar only draws the amount beside it.
 */
export function MonthBars({ model, onOpen }: Props) {
  const s = t.summary;
  const [all, setAll] = useState(false);
  const { recent, older } = model;
  const rows = all ? [...older, ...recent] : recent;
  const first = older[0];
  const last = older[older.length - 1];
  return (
    <>
      <ul className="month-bars">
        {rows.map((row) => (
          <MonthItem key={row.month} row={row} onOpen={onOpen} />
        ))}
      </ul>
      {first !== undefined && last !== undefined ? (
        <button
          type="button"
          className="summary-card__more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? (
            <>
              {s.showLess}
              <ChevronLeftIcon className="icon" />
            </>
          ) : (
            <>
              {s.showMonths(first.label, last.label)}
              <ChevronRightIcon className="icon" />
            </>
          )}
        </button>
      ) : null}
      <p className="summary-card__hint">{s.monthHint}</p>
    </>
  );
}

function MonthItem({ row, onOpen }: { row: MonthRow; onOpen: (month: string) => void }) {
  return (
    <li>
      <button
        type="button"
        className="month-bars__row month-bars__row--button"
        aria-label={t.summary.openMonth(formatMonth(row.month), row.amount ?? '')}
        onClick={() => onOpen(row.month)}
      >
        <span className="month-bars__label">{row.label}</span>
        <meter className="month-bars__meter" min={0} max={100} value={row.bar} aria-hidden="true" />
        <span className="month-bars__amount">{row.amount}</span>
      </button>
    </li>
  );
}
