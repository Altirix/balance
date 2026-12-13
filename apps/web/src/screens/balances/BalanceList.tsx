import { useState } from 'react';
import { ChevronRightIcon } from '../../components/icons';
import { ChildLink } from '../../components/ChildLink';
import type { BalanceRow } from '../../features/settlements/view';
import { formatSigned } from '../../features/settlements/money';
import { t } from '../../i18n';
import { COLLAPSED_ROWS, SMALL_GROUP } from './collapse';

interface BalanceListProps {
  rows: readonly BalanceRow[];
  currency: string;
  /** A new group with no expenses (board NewGroup): rows show no state, only €0.00. */
  fresh?: boolean;
}

function directionText(row: BalanceRow): string {
  const s = t.balances;
  if (row.direction === 'owed') return s.isOwed;
  if (row.direction === 'owes') return s.owes;
  return s.settled;
}

/**
 * Balance of every member (board Main): number, name, state in words, signed amount. Sign and
 * words say the same, so colour is extra. The whole row is a link to the member screen (D46),
 * with a chevron (D47).
 */
export function BalanceList({ rows, currency, fresh = false }: BalanceListProps) {
  const [all, setAll] = useState(false);
  const big = rows.length > SMALL_GROUP;
  // A big group shows the largest balances first, five rows, and the rest behind "Show all".
  const ordered = big ? [...rows].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)) : rows;
  const shown = big && !all ? ordered.slice(0, COLLAPSED_ROWS) : ordered;
  return (
    <>
      <ul className="balance-list">
        {shown.map((row) => (
          <li key={row.memberId} className="balance-item">
            <ChildLink
              to={`/group/member/${row.memberId}`}
              className="balance-row"
              direction={row.direction}
            >
              <span className="balance-row__name">
                {row.name}
                {row.isMe ? ` (${t.balances.you})` : ''}
              </span>
              {fresh ? null : <span className="balance-row__state">{directionText(row)}</span>}
              <span className="balance-row__amount">{formatSigned(row.amount, currency)}</span>
              <ChevronRightIcon className="icon row-chevron" />
            </ChildLink>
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
