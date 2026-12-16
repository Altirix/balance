import type { CategorySpend } from '@balance/core';
import { formatAmount } from '../../features/settlements/money';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';
import { donutSlices, formatWholePercent, swatchOf } from './donut';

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
  const slices = donutSlices(rows, s.otherSlice);
  let used = 0;
  const arcs = slices.map((slice) => {
    const length = slice.percent / PERCENT_HUNDREDTHS;
    const offset = START_OFFSET - used;
    used += length;
    return { slice, length, offset };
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
          {arcs.map(({ slice, length, offset }) => (
            <circle
              key={slice.key}
              cx={CENTER}
              cy={CENTER}
              r={RADIUS}
              fill="none"
              pathLength={FULL}
              stroke={slice.fill}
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
      {arcs.length > 0 ? (
        <ul className="chart-legend" aria-hidden="true">
          {slices.map((slice) => (
            <li key={slice.key} className="chart-legend__item">
              <svg className="chart__swatch summary-table__swatch" viewBox="0 0 12 12">
                <rect width="12" height="12" rx="3" fill={slice.fill} />
              </svg>
              {slice.icon === '' ? '' : `${slice.icon} `}
              {slice.name} {formatWholePercent(slice.percent)}
            </li>
          ))}
        </ul>
      ) : null}
      <TableScroll label={s.categoryTable}>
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
                    <rect width="12" height="12" rx="3" fill={swatchOf(slices, row.categoryId)} />
                  </svg>
                  <span aria-hidden="true">{row.icon}</span> {row.name}
                </th>
                <td>{formatAmount(row.total, currency)}</td>
                <td>{formatWholePercent(row.percent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </>
  );
}
