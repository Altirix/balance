import type { Transfer } from '@balance/core';
import { Link } from 'react-router-dom';
import { CheckIcon, ChevronRightIcon } from '../../components/icons';
import { formatAmount } from '../../features/settlements/money';
import type { BalanceView } from '../../features/settlements/view';
import { t } from '../../i18n';

/** Lines of other members' transfers shown before "and N more" (board BalancesSquare). */
const OTHERS_SHOWN = 2;

function settlePath(transfer: Transfer): string {
  const query = new URLSearchParams({ from: transfer.from, to: transfer.to });
  return `/group/settle?${query.toString()}`;
}

interface YourTransfersProps {
  view: BalanceView;
  memberId: string;
}

/**
 * The card of the member's own transfers (boards Main, BalancesOwed, BalancesSquare): "You pay"
 * with a round accent button per transfer, or "You get" with a round button that marks it as
 * received, or "Nothing for you to pay", and "Settle up ›" in the head (the only Settle up on the
 * screen since 13 Dec). Under it, up to two transfers between others, then
 * "and N more" to Settle up. Every line opens Settle up with that transfer filled in.
 */
export function YourTransfers({ view, memberId }: YourTransfersProps) {
  const s = t.balances;
  const money = (minor: number) => formatAmount(minor, view.currency);
  const paying = view.transfers.filter((x) => x.from === memberId);
  const getting = view.transfers.filter((x) => x.to === memberId);
  const others = view.transfers.filter((x) => x.from !== memberId && x.to !== memberId);
  const mine = paying.length > 0 ? paying : getting;
  const total = mine.reduce((sum, x) => sum + x.amount, 0);
  const head =
    paying.length > 0
      ? s.youPay(paying.length)
      : getting.length > 0
        ? s.youGet(getting.length)
        : s.nothingForYou;
  const shownOthers = others.slice(0, OTHERS_SHOWN);
  const moreOthers = others.length - shownOthers.length;
  return (
    <section aria-label={s.yourTransfers} className="your-transfers">
      <p className="your-transfers__head">
        <span className="your-transfers__title">{head}</span>
        {mine.length > 0 ? <span className="your-transfers__total">{money(total)}</span> : null}
        <Link className="your-transfers__settle" to="/group/settle">
          {t.common.settleUp}
          <span aria-hidden="true">›</span>
        </Link>
      </p>
      {mine.map((x) => {
        const pays = x.from === memberId;
        const amount = money(x.amount);
        return (
          <Link
            key={`${x.from}:${x.to}`}
            className="your-transfers__row"
            to={settlePath(x)}
            aria-label={
              pays
                ? s.payLabel(view.nameOf(x.to), amount)
                : s.receiveLabel(amount, view.nameOf(x.from))
            }
          >
            <span className="your-transfers__route">
              {pays ? s.routeFromYou(view.nameOf(x.to)) : s.routeToYou(view.nameOf(x.from))}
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
      {shownOthers.map((x) => (
        <Link key={`${x.from}:${x.to}`} className="your-transfers__other" to={settlePath(x)}>
          <span>{s.others(view.nameOf(x.from), view.nameOf(x.to), money(x.amount))}</span>
          <ChevronRightIcon />
        </Link>
      ))}
      {moreOthers > 0 ? (
        <Link className="your-transfers__other" to="/group/settle">
          <span>{s.othersMore(moreOthers)}</span>
          <ChevronRightIcon />
        </Link>
      ) : null}
    </section>
  );
}
