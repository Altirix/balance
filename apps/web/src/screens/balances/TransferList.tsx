import type { Transfer } from '@balance/core';
import { Link } from 'react-router-dom';
import { formatAmount } from '../../features/settlements/money';
import { t } from '../../i18n';
import '../../styles/pay.css';

interface TransferListProps {
  transfers: readonly Transfer[];
  currency: string;
  nameOf: (memberId: string) => string;
  /** True when the Pay button shows for a transfer: this member pays, and the payee has details. */
  canPay?: (transfer: Transfer) => boolean;
}

/**
 * Suggested transfers as cards. Each card opens Settle up with from, to, and amount filled in.
 * A transfer the current member can pay shows its Pay button inside the same card, under the text.
 */
export function TransferList({ transfers, currency, nameOf, canPay }: TransferListProps) {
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
            {canPay?.(transfer) ? (
              <Link
                className="button button--secondary transfer-pay"
                to={`/group/pay?${query.toString()}`}
                aria-label={t.pay.transferPay(nameOf(transfer.to))}
              >
                {t.pay.screen.title}
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
