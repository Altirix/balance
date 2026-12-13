import type { MonthRow } from '../../features/summary/view';

/**
 * By month (board SummaryYear): a bar for each month and its amount, or "–" for none. The bar
 * only draws the amount written beside it.
 */
export function MonthBars({ rows }: { rows: readonly MonthRow[] }) {
  return (
    <ul className="month-bars">
      {rows.map((row) => (
        <li key={row.month} className="month-bars__row">
          <span className="month-bars__label">{row.label}</span>
          <meter
            className="month-bars__meter"
            min={0}
            max={100}
            value={row.bar}
            aria-hidden="true"
          />
          <span className="month-bars__amount">{row.amount ?? '–'}</span>
        </li>
      ))}
    </ul>
  );
}
