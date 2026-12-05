import type { MonthSpend } from '@balance/core';
import { formatAmount } from '../../features/settlements/money';
import { formatMonth, formatMonthShort } from '../../features/summary';
import { t } from '../../i18n';

/** Bar chart geometry in SVG user units. */
const WIDTH = 320;
const BAR_AREA = 100;
const LABEL_AREA = 18;
const GAP = 6;
/** A lone month does not stretch into one wide block. */
const MAX_BAR = 48;
const MIN_BAR = 1;

interface MonthChartProps {
  months: readonly MonthSpend[];
  currency: string;
}

/** Bars of spending by month, the newest in the primary colour, with a table of the same data. */
export function MonthChart({ months, currency }: MonthChartProps) {
  const s = t.summary;
  const first = months[0];
  const last = months[months.length - 1];
  if (first === undefined || last === undefined) return null;
  const largest = Math.max(0, ...months.map((m) => m.total));
  const slot = WIDTH / months.length;
  const barWidth = Math.min(MAX_BAR, Math.max(1, slot - GAP));

  return (
    <>
      <svg
        className="chart chart--months"
        viewBox={`0 0 ${WIDTH} ${BAR_AREA + LABEL_AREA}`}
        role="img"
        aria-label={s.monthChart(formatMonth(first.month), formatMonth(last.month))}
      >
        {months.map((m, i) => {
          const height =
            m.total > 0 && largest > 0
              ? Math.max(MIN_BAR, Math.round((m.total / largest) * BAR_AREA))
              : 0;
          const x = i * slot + (slot - barWidth) / 2;
          return (
            <g key={m.month}>
              <rect
                className={
                  i === months.length - 1 ? 'chart__bar chart__bar--current' : 'chart__bar'
                }
                x={x}
                y={BAR_AREA - height}
                width={barWidth}
                height={height}
                rx={2}
              />
              <text
                className="chart__label"
                x={x + barWidth / 2}
                y={BAR_AREA + LABEL_AREA - 4}
                textAnchor="middle"
              >
                {formatMonthShort(m.month)}
              </text>
            </g>
          );
        })}
      </svg>
      <details className="summary-details">
        <summary>{s.monthTable}</summary>
        <table className="summary-table">
          <caption className="sr-only">{s.monthTable}</caption>
          <thead>
            <tr>
              <th scope="col">{s.columnMonth}</th>
              <th scope="col">{s.columnAmount}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <th scope="row">{formatMonth(m.month)}</th>
                <td>{formatAmount(m.total, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
