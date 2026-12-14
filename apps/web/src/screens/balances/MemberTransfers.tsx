import type { Transfer } from '@balance/core';
import { Link, useLocation } from '../../app/router';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import { originState } from '../../features/navigation/up';
import type { MemberView } from '../../features/settlements/member';
import { formatAmount } from '../../features/settlements/money';
import { t } from '../../i18n';

/*
 * The transfers card of the member screen (boards Person, PersonPaysYou, PersonSeveral; gap 70).
 * One transfer of yours: a card that says it ("You pay Ines €188.01", "Jonas pays you €40.00").
 * Anything else: "Transfers with Tiago · 2", your lines with a round button, then the others'
 * lines, muted, "not yours to pay". A payment of yours opens Pay when the payee saved payment
 * details, else Settle up; every other line opens Settle up with it filled in.
 */

interface MemberTransfersProps {
  member: MemberView;
  /** The viewer's member id. */
  meId: string;
  currency: string;
  /** True when the member saved payment details: your payment to them opens Pay. */
  canPay: boolean;
  nameOf: (id: string) => string;
}

function query(transfer: Transfer): string {
  return new URLSearchParams({ from: transfer.from, to: transfer.to }).toString();
}

export function MemberTransfers({ member, meId, currency, canPay, nameOf }: MemberTransfersProps) {
  const location = useLocation();
  const money = (minor: number) => formatAmount(minor, currency);
  // Your payment opens Pay when the payee has details to pay to (gap 70).
  const pathOf = (x: Transfer) =>
    x.from === meId && canPay ? `/group/pay?${query(x)}` : `/group/settle?${query(x)}`;
  const only = member.transfers.length === 1 ? member.transfers[0] : undefined;
  if (only !== undefined && (only.from === meId || only.to === meId)) {
    return (
      <OneTransfer
        transfer={only}
        pays={only.from === meId}
        name={member.name}
        amount={money(only.amount)}
        to={pathOf(only)}
        state={originState(location)}
      />
    );
  }
  const total = member.transfers.reduce((sum, x) => sum + x.amount, 0);
  const mine = member.transfers.filter((x) => x.from === meId || x.to === meId);
  const others = member.transfers.filter((x) => x.from !== meId && x.to !== meId);
  const b = t.balances;
  const m = t.member;
  return (
    <section aria-label={m.transfersWith(member.name)} className="your-transfers member-transfers">
      <p className="your-transfers__head">
        <span className="your-transfers__title">
          {m.transfersWithCount(member.name, member.transfers.length)}
        </span>
        <span className="your-transfers__total">{money(total)}</span>
      </p>
      {mine.map((x) => {
        const pays = x.from === meId;
        const amount = money(x.amount);
        return (
          <Link
            key={`${x.from}:${x.to}`}
            className="your-transfers__row"
            to={pathOf(x)}
            state={originState(location)}
            aria-label={
              pays ? b.payLabel(nameOf(x.to), amount) : b.receiveLabel(amount, nameOf(x.from))
            }
          >
            <span className="your-transfers__route">
              {pays ? b.routeFromYou(nameOf(x.to)) : b.routeToYou(nameOf(x.from))}
            </span>
            <span className="your-transfers__amount">{amount}</span>
            <span
              className="your-transfers__go"
              data-kind={pays ? 'pay' : 'receive'}
              aria-hidden="true"
            >
              {pays ? <ChevronRightIcon /> : <CheckIcon />}
            </span>
          </Link>
        );
      })}
      {others.map((x) => (
        <Link
          key={`${x.from}:${x.to}`}
          className="your-transfers__other"
          to={pathOf(x)}
          state={originState(location)}
        >
          <span>{m.notYours(nameOf(x.from), nameOf(x.to), money(x.amount))}</span>
          <ChevronRightIcon />
        </Link>
      ))}
    </section>
  );
}

interface OneTransferProps {
  transfer: Transfer;
  pays: boolean;
  name: string;
  amount: string;
  to: string;
  state: unknown;
}

/** Boards Person and PersonPaysYou: your one transfer with the member, as a card. */
function OneTransfer({ pays, name, amount, to, state }: OneTransferProps) {
  const m = t.member;
  return (
    <Link
      className="member-transfer"
      to={to}
      state={state}
      aria-label={pays ? m.pay(name, amount) : m.paysYouLabel(name, amount)}
    >
      <span className="member-transfer__text" aria-hidden="true">
        <span className="member-transfer__title">{m.transfersTitle}</span>
        <span className="member-transfer__line">
          {pays ? m.youPay(name) : m.paysYou(name)} <b>{amount}</b>
        </span>
        {pays ? null : <span className="member-transfer__hint">{m.recordHint}</span>}
      </span>
      <span className="member-transfer__go" data-kind={pays ? 'pay' : 'receive'} aria-hidden="true">
        {pays ? <ChevronRightIcon /> : <CheckIcon />}
      </span>
    </Link>
  );
}
