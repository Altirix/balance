import type { Transfer } from '@balance/core';
import { Link } from '../../app/router';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import { formatAmount } from '../../features/currency/format';
import type { BalanceView } from '../../features/settlements/model';
import { t } from '../../i18n';

/** The Expenses search that lists every payment: "All payments" and "View payments" open it. */
export const ALL_PAYMENTS = { to: '/expenses', state: { query: 'is:payment' } } as const;

export const settlePath = (x: Transfer, page = 'settle') =>
  `/group/${page}?${new URLSearchParams({ from: x.from, to: x.to }).toString()}`;

/**
 * One transfer of mine on a transfers card (boards Main, PersonSeveral): "You → Ines" with the
 * amount and a round button, a chevron to pay or a tick to mark it received.
 */
export function MyTransfer(props: {
  x: Transfer;
  view: BalanceView;
  meId: string;
  to: string;
  state?: unknown;
}) {
  const b = t.balances;
  const { x, view } = props;
  const pays = x.from === props.meId;
  const amount = formatAmount(x.amount, view.currency);
  return (
    <Link
      className="your-transfers__row"
      to={props.to}
      state={props.state}
      aria-label={
        pays ? b.payLabel(view.nameOf(x.to), amount) : b.receiveLabel(amount, view.nameOf(x.from))
      }
    >
      <span className="your-transfers__route">
        {pays ? b.routeFromYou(view.nameOf(x.to)) : b.routeToYou(view.nameOf(x.from))}
      </span>
      <span className="your-transfers__amount">{amount}</span>
      <span className="round-go" data-kind={pays ? 'pay' : 'receive'} aria-hidden="true">
        {pays ? <ChevronRightIcon /> : <CheckIcon />}
      </span>
    </Link>
  );
}

/** A muted line for a transfer between others, or a link to more of them. */
export function OtherLine(props: { text: string; to: string; state?: unknown }) {
  return (
    <Link className="your-transfers__other" to={props.to} state={props.state}>
      <span>{props.text}</span>
      <ChevronRightIcon />
    </Link>
  );
}
