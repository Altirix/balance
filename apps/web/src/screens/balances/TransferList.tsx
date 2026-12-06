import type { Transfer } from '@balance/core';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { originState } from '../../features/navigation/up';
import { formatAmount } from '../../features/settlements/money';
import { t } from '../../i18n';
import '../../styles/pay.css';

interface TransferListProps {
  transfers: readonly Transfer[];
  currency: string;
  nameOf: (memberId: string) => string;
  /** True when the Pay button shows for a transfer: this member pays, and the payee has details. */
  canPay?: (transfer: Transfer) => boolean;
  /**
   * Big groups: only the first `visible` transfers show (the member's own, already first), the
   * rest wait behind "Show all". Leave it out to show every transfer.
   */
  visible?: number;
}

/**
 * Suggested transfers as cards. Each card opens Settle up with from, to, and amount filled in.
 * A transfer the current member can pay shows its Pay button inside the same card, under the text.
 */
export function TransferList({ transfers, currency, nameOf, canPay, visible }: TransferListProps) {
  const location = useLocation();
  const [all, setAll] = useState(false);
  const collapsed = visible !== undefined && transfers.length > visible;
  const shown = collapsed && !all ? transfers.slice(0, visible) : transfers;
  return (
    <>
      <ul className="transfer-list">
        {shown.map((transfer) => {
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
                  state={originState(location)}
                  aria-label={t.pay.transferPay(nameOf(transfer.to))}
                >
                  {t.pay.screen.title}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      {collapsed ? (
        <button
          type="button"
          className="button button--secondary button--block"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? t.balances.showFewer : t.balances.showAll(transfers.length)}
        </button>
      ) : null}
    </>
  );
}
