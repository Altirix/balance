import type { BalanceRow } from '../../features/settlements/view';
import { formatSigned } from '../../features/settlements/money';
import { t } from '../../i18n';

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
  return (
    <ul className="balance-list">
      {rows.map((row) => (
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
  );
}
