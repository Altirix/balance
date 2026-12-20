import type { Transfer } from '@balance/core';
import type { ReactNode } from 'react';
import { Link } from '../app/router';
import type { BalanceView } from '../features/settlements/model';
import { t } from '../i18n';
import { CheckIcon, ChevronRightIcon } from './icons';
import { formatAmount } from './money';
import '../styles/transfer-card.css';

const b = t.balances;

/*
 * The soft accent card of transfers (boards Main, BalancesOwed, BalancesSquare, PersonSeveral): a
 * mono head line, then my transfers as rows with a round button and the others' as muted lines.
 * Every row opens the transfer (Settle up or Pay).
 */

interface TransferCardProps {
  /** The card's accessible name. */
  label: string;
  /** "You pay 2", in the accent. */
  title: ReactNode;
  /** The muted sum after the title. */
  total?: ReactNode;
  /** A link at the end of the head line, such as Settle up ›. */
  action?: { to: string; text: string };
  /** Layout glue from the screen (a margin). */
  className?: string;
  children: ReactNode;
}

export function TransferCard({
  label,
  title,
  total,
  action,
  className,
  children,
}: TransferCardProps) {
  return (
    <section
      aria-label={label}
      className={className === undefined ? 'transfers' : `transfers ${className}`}
    >
      <p className="transfers__head">
        <span className="transfers__title">{title}</span>
        {total === undefined ? null : <span className="transfers__total">{total}</span>}
        {action === undefined ? null : (
          <Link className="transfers__action" to={action.to}>
            {action.text}
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </p>
      {children}
    </section>
  );
}

/** A round button at the end of a transfer: an accent chevron to pay, a quiet tick to receive. */
export function RoundGo({ kind, big = false }: { kind: 'pay' | 'receive'; big?: boolean }) {
  return (
    <span
      className={big ? 'round-go round-go--big' : 'round-go'}
      data-kind={kind}
      aria-hidden="true"
    >
      {kind === 'pay' ? <ChevronRightIcon /> : <CheckIcon />}
    </span>
  );
}

interface TransferRowProps {
  x: Transfer;
  view: BalanceView;
  meId: string;
  /** Where the row opens: Settle up or Pay, with the transfer filled in. */
  to: string;
  state?: unknown;
}

/**
 * One transfer of mine: "You → Ines", the amount and the round button, a chevron to pay or a
 * tick to mark it received.
 */
export function TransferRow({ x, view, meId, to, state }: TransferRowProps) {
  const pays = x.from === meId;
  const amount = formatAmount(x.amount, view.currency);
  const other = view.nameOf(pays ? x.to : x.from);
  return (
    <Link
      className="transfers__row"
      to={to}
      state={state}
      aria-label={pays ? b.payLabel(other, amount) : b.receiveLabel(amount, other)}
    >
      <span className="transfers__route">{pays ? b.routeFromYou(other) : b.routeToYou(other)}</span>
      <span className="transfers__amount">{amount}</span>
      <RoundGo kind={pays ? 'pay' : 'receive'} />
    </Link>
  );
}

/** A muted line for a transfer between others, or a link to more of them. */
export function OtherTransfer(props: { text: string; to: string; state?: unknown }) {
  return (
    <Link className="transfers__other" to={props.to} state={props.state}>
      <span className="transfers__other-text">{props.text}</span>
      <ChevronRightIcon />
    </Link>
  );
}
