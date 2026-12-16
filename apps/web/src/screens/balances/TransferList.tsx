import type { Transfer } from '@balance/core';
import { Link } from 'react-router-dom';
import { formatAmount } from '../../features/settlements/money';
import { t } from '../../i18n';
import '../../styles/pay.css';

interface TransferListProps {
  transfers: readonly Transfer[];
  currency: string;
  nameOf: (memberId: string) => string;
}

/**
 * Suggested transfers as cards. Each card opens Settle up with from, to, and amount filled in.
 * The card is the one tap target (D47): Pay is on the member screen of the payee.
 */
export function TransferList({ transfers, currency, nameOf }: TransferListProps) {
  return (
    <ul className="transfer-list">
      {transfers.map((transfer) => {
        const query = new URLSearchParams({ from: transfer.from, to: transfer.to });
        return (
          <li key={`${transfer.from}:${transfer.to}`} className="transfer-item">
            <Link className="transfer-card" to={`/group/settle?${query.toString()}`}>
              <span className="transfer-card__text">
                {t.balances.transferText(nameOf(transfer.from), nameOf(transfer.to))}
              </span>
              <strong className="transfer-card__amount">
                {formatAmount(transfer.amount, currency)}
              </strong>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
