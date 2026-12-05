import { useState } from 'react';
import type { BalanceRow } from '../../features/settlements/view';
import { formatSigned } from '../../features/settlements/money';
import { t } from '../../i18n';
import { COLLAPSED_ROWS, SMALL_GROUP } from './collapse';

interface BalanceListProps {
  rows: readonly BalanceRow[];
  currency: string;
}

function directionText(row: BalanceRow): string {
  const s = t.balances;
  if (row.direction === 'owed') return s.isOwed;
  if (row.direction === 'owes') return s.owes;
  return s.settled;
}

/**
 * Balance of every member with a signed amount and a bar. The bar grows right for +, left for -,
 * and scales to the largest absolute balance. Sign and words say the same, so colour is extra.
 */
export function BalanceList({ rows, currency }: BalanceListProps) {
  const [all, setAll] = useState(false);
  const big = rows.length > SMALL_GROUP;
  // A big group shows the largest balances first, five rows, and the rest behind "Show all".
  const ordered = big ? [...rows].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)) : rows;
  const shown = big && !all ? ordered.slice(0, COLLAPSED_ROWS) : ordered;
  return (
    <>
      <ul className="balance-list">
        {shown.map((row) => (
          <li key={row.memberId} className="balance-row" data-direction={row.direction}>
            <span className="balance-row__avatar" aria-hidden="true">
              {row.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="balance-row__who">
              <span className="balance-row__name">
                {row.name}
                {row.isMe ? ` (${t.balances.you})` : ''}
              </span>
              <span className="balance-row__state">{directionText(row)}</span>
            </span>
            <span className="balance-row__bar" aria-hidden="true">
              <span
                className="balance-row__fill"
                style={{ width: `${row.barPercent / 2}%` }}
                data-testid="balance-bar"
              />
            </span>
            <span className="balance-row__amount">{formatSigned(row.amount, currency)}</span>
          </li>
        ))}
      </ul>
      {big ? (
        <button
          type="button"
          className="button button--secondary button--block"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? t.balances.showFewer : t.balances.showAll(rows.length)}
        </button>
      ) : null}
    </>
  );
}
