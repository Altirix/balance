import { useState } from 'react';
import type { MonthSpend } from '@balance/core';
import { TableScroll } from '../../components/TableScroll';
import { formatAmount } from '../../features/settlements/money';
import { formatMonth, formatMonthShort } from '../../features/summary';
import { t } from '../../i18n';

/** Bar chart geometry in SVG user units. One unit is one CSS pixel: the chart scrolls sideways. */
const SLOT = 44;
const BAR = 28;
const BAR_AREA = 110;
const LABEL_AREA = 34;
const MIN_BAR = 1;

interface MonthChartProps {
  months: readonly MonthSpend[];
  currency: string;
}

/**
 * Bars of spending by month, the newest in the primary colour. Every month is drawn and the
 * chart scrolls sideways. Tap or focus a bar to read its amount; the table has all of them.
 */
export function MonthChart({ months, currency }: MonthChartProps) {
  const s = t.summary;
  const lastIndex = months.length - 1;
  const [picked, setPicked] = useState<number | null>(null);
  const first = months[0];
  const last = months[lastIndex];
  if (first === undefined || last === undefined) return null;
  const shown = months[picked ?? lastIndex] ?? last;
  const largest = Math.max(0, ...months.map((m) => m.total));
  const width = months.length * SLOT;

  return (
    <figure className="summary__figure">
      <TableScroll label={s.monthScrollLabel}>
        <svg
          className="chart chart--months"
          width={width}
          height={BAR_AREA + LABEL_AREA}
          viewBox={`0 0 ${width} ${BAR_AREA + LABEL_AREA}`}
          role="group"
          aria-label={s.monthChart(formatMonth(first.month), formatMonth(last.month))}
        >
          {months.map((m, i) => {
            const height =
              m.total > 0 && largest > 0
                ? Math.max(MIN_BAR, Math.round((m.total / largest) * BAR_AREA))
                : 0;
            const x = i * SLOT + (SLOT - BAR) / 2;
            const [year, mon] = m.month.split('-');
            const showYear = i === 0 || mon === '01';
            const current = i === (picked ?? lastIndex);
            return (
              <g
                key={m.month}
                className="chart__month"
                role="button"
                tabIndex={0}
                aria-pressed={current}
                aria-label={s.monthBar(formatMonth(m.month), formatAmount(m.total, currency))}
                onClick={() => setPicked(i)}
                onFocus={() => setPicked(i)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setPicked(i);
                  }
                }}
              >
                <rect
                  className="chart__hit"
                  x={i * SLOT}
                  y={0}
                  width={SLOT}
                  height={BAR_AREA + LABEL_AREA}
                />
                <rect
                  className={current ? 'chart__bar chart__bar--current' : 'chart__bar'}
                  x={x}
                  y={BAR_AREA - height}
                  width={BAR}
                  height={height}
                  rx={2}
                />
                <text
                  className="chart__label"
                  x={x + BAR / 2}
                  y={BAR_AREA + 14}
                  textAnchor="middle"
                >
                  {formatMonthShort(m.month)}
                </text>
                {showYear ? (
                  <text
                    className="chart__label chart__label--year"
                    x={x + BAR / 2}
                    y={BAR_AREA + 28}
                    textAnchor="middle"
                  >
                    {year}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </TableScroll>
      <figcaption className="summary__meta">{s.monthCaption}</figcaption>
      <p className="summary__meta summary__picked" aria-live="polite">
        {s.monthPicked(formatMonth(shown.month), formatAmount(shown.total, currency))}
      </p>
      <details className="summary-details">
        <summary>{s.monthTable}</summary>
        <TableScroll label={s.monthTable}>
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
        </TableScroll>
      </details>
    </figure>
  );
}
