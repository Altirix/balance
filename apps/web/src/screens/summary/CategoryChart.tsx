import type { CategorySpend } from '@balance/core';
import { CATEGORY_PALETTE } from '@balance/schema';
import { formatAmount } from '../../features/settlements/money';
import { formatPercent } from '../../features/summary';
import { t } from '../../i18n';

/** Donut geometry in SVG user units. `pathLength` is 100, so a segment length is a percent. */
const VIEW = 42;
const CENTER = VIEW / 2;
const RADIUS = 15.9155;
const STROKE = 6;
const FULL = 100;
const PERCENT_HUNDREDTHS = 100;
/** Dash offset that starts the first segment at 12 o'clock. */
const START_OFFSET = 25;

interface CategoryChartProps {
  rows: readonly CategorySpend[];
  total: number;
  currency: string;
}

/** Donut of spending by category, with a table that has the same numbers. */
export function CategoryChart({ rows, total, currency }: CategoryChartProps) {
  const s = t.summary;
  const slices = rows.filter((row) => row.percent > 0);
  let used = 0;
  const arcs = slices.map((row) => {
    const length = row.percent / PERCENT_HUNDREDTHS;
    const offset = START_OFFSET - used;
    used += length;
    return { row, length, offset };
  });
  const totalText = formatAmount(total, currency);

  return (
    <>
      {arcs.length > 0 ? (
        <svg
          className="chart"
          viewBox={`0 0 ${VIEW} ${VIEW}`}
          role="img"
          aria-label={s.categoryChart(totalText)}
        >
          <circle
            className="chart__track"
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            strokeWidth={STROKE}
          />
          {arcs.map(({ row, length, offset }) => (
            <circle
              key={row.categoryId}
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              pathLength={FULL}
              stroke={CATEGORY_PALETTE[row.color]}
              strokeWidth={STROKE}
              strokeDasharray={`${length} ${FULL - length}`}
              strokeDashoffset={offset}
            />
          ))}
          <text className="chart__center" x={CENTER} y={CENTER + 1.5} textAnchor="middle">
            {totalText}
          </text>
        </svg>
      ) : (
        <p className="notice">{s.noPositive}</p>
      )}
      <table className="summary-table">
        <caption className="sr-only">{s.categoryTable}</caption>
        <thead>
          <tr>
            <th scope="col">{s.columnCategory}</th>
            <th scope="col">{s.columnAmount}</th>
            <th scope="col">{s.columnShare}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.categoryId}>
              <th scope="row">
                <svg
                  className="chart__swatch summary-table__swatch"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                >
                  <rect width="12" height="12" rx="3" fill={CATEGORY_PALETTE[row.color]} />
                </svg>
                <span aria-hidden="true">{row.icon}</span> {row.name}
              </th>
              <td>{formatAmount(row.total, currency)}</td>
              <td>{formatPercent(row.percent)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
