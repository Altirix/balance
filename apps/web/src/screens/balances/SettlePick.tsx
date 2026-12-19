import type { ReactNode } from 'react';
import type { Transfer } from '@balance/core';
import { Dropdown } from '../../components/Dropdown';
import { FieldError } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { formatAmount } from '../../features/currency/format';
import type { BalanceView } from '../../features/settlements/model';
import { t } from '../../i18n';

export type Pair = Pick<Transfer, 'from' | 'to'>;

/** What "Choose a payment" has picked: a suggested transfer by its place, or another pair. */
export interface PickState {
  chosen: number | 'other';
  other: Pair;
}

/** I pay the first other member, for "Or record another payment". */
function firstOther(ids: readonly string[], meId: string): Pair {
  const from = ids.includes(meId) ? meId : (ids[0] ?? '');
  return { from, to: ids.find((id) => id !== from) ?? '' };
}

/**
 * Where "Choose a payment" starts: the payment Settle up shows (`pair`), as its suggested transfer
 * or as another pair; with no pair, me paying the first other member.
 */
export function startPick(
  view: BalanceView,
  ids: readonly string[],
  meId: string,
  pair: Pair | null,
): PickState {
  const i =
    pair === null ? -1 : view.transfers.findIndex((x) => x.from === pair.from && x.to === pair.to);
  return {
    chosen: i >= 0 ? i : 'other',
    other: i >= 0 || pair === null ? firstOther(ids, meId) : pair,
  };
}

interface SettlePickProps {
  /** What it has picked while it shows over Settle up; null while hidden. */
  picking: PickState | null;
  view: BalanceView;
  meId: string;
  ids: readonly string[];
  /** The payment Settle up shows. */
  pair: Pair;
  onPick: (pick: PickState) => void;
  /** The currency and the photos of the payment. They stay mounted while hidden, so they stay. */
  withPayment: ReactNode;
  onBack: () => void;
  onUse: (pair: Pair) => void;
}

/**
 * Choose a payment (board SettleUpPick), opened from "1 of 3": the suggested transfers as radios,
 * or any member paying any member; a photo and the currency of the payment. "Use this payment"
 * goes back with the pair; the amount is set there.
 */
export function SettlePick(props: SettlePickProps) {
  const s = t.balances.settle;
  const { view, meId } = props;
  const open = props.picking !== null;
  const pick = props.picking ?? startPick(view, props.ids, meId, props.pair);
  const picked = pick.chosen === 'other' ? pick.other : (view.transfers[pick.chosen] ?? pick.other);
  const role = (x: Pair) => (x.from === meId ? s.youPay : x.to === meId ? s.paysYou : null);
  const row = (text: ReactNode, sub: string | null) => (
    <span className="settle-pick__text">
      <span>{text}</span>
      {sub === null ? null : <span className="settle-pick__sub">{sub}</span>}
    </span>
  );
  return (
    <section aria-labelledby="screen-title" className="settle settle-pick" hidden={!open}>
      {open ? (
        <PageHeader title={s.pickTitle} backLabel={t.common.backToBalances} onBack={props.onBack} />
      ) : null}
      {view.transfers.length > 0 ? (
        <>
          <h2 id="pick-suggested" className="settle-pick__head">
            {s.pickSuggested}
          </h2>
          <div role="radiogroup" aria-labelledby="pick-suggested" className="settle-pick__card">
            {view.transfers.map((x, i) => (
              <label key={`${x.from}:${x.to}`} className="settle-pick__row">
                <input
                  type="radio"
                  name="settle-pick"
                  checked={pick.chosen === i}
                  onChange={() => props.onPick({ ...pick, chosen: i })}
                />
                {row(s.arrow(view.nameOf(x.from), view.nameOf(x.to)), role(x))}
                <span className="settle-pick__amount">{formatAmount(x.amount, view.currency)}</span>
              </label>
            ))}
          </div>
        </>
      ) : null}
      <h2 className="settle-pick__head">{s.pickOther}</h2>
      <div className="settle-pick__pair">
        {(['from', 'to'] as const).map((side) => (
          <div key={side} className="field">
            <label className="field__label" htmlFor={`settle-${side}`}>
              {t.common[side]}
            </label>
            <span className="settle-pick__select">
              <Dropdown
                id={`settle-${side}`}
                className="input dropdown-field"
                value={picked[side]}
                options={view.rows.map((r) => r.memberId)}
                name={(id) => view.rows.find((r) => r.memberId === id)?.name ?? ''}
                onChange={(id) =>
                  props.onPick({ chosen: 'other', other: { ...picked, [side]: id } })
                }
              />
            </span>
          </div>
        ))}
      </div>
      <p className="field__hint">{s.pickOtherHint}</p>
      <FieldError>{picked.from === picked.to && s.sameMember}</FieldError>
      {props.withPayment}
      <div className="form-actions">
        <button
          type="button"
          className="button button--block"
          disabled={picked.from === picked.to}
          onClick={() => props.onUse(picked)}
        >
          {s.usePayment}
        </button>
      </div>
    </section>
  );
}
