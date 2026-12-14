import { useState, type ReactNode } from 'react';
import { CurrencyPicker } from '../../components/CurrencyPicker';
import { PageHeader } from '../../components/PageHeader';
import { CameraIcon } from '../../components/icons';
import { formatAmount } from '../../features/settlements/money';
import type { BalanceView } from '../../features/settlements/view';
import { t } from '../../i18n';

export interface Pair {
  from: string;
  to: string;
}

interface SettlePickProps {
  /** Shown over Settle up. It stays mounted while hidden, so its photos stay. */
  open: boolean;
  view: BalanceView;
  memberId: string;
  pair: Pair;
  currency: string;
  onCurrency: (code: string) => void;
  /** The photos of the payment (`PhotoSection`), kept mounted by the screen. */
  photos: ReactNode;
  onBack: () => void;
  onUse: (pair: Pair) => void;
}

/**
 * Choose a payment (board SettleUpPick), opened from "1 of 3" on Settle up: the suggested
 * transfers as radios, or any member paying any member; then a photo and the currency of the
 * payment. "Use this payment" goes back with the pair; the amount is set there.
 */
export function SettlePick(props: SettlePickProps) {
  const s = t.balances.settle;
  const { view } = props;
  const suggestedIndex = view.transfers.findIndex(
    (x) => x.from === props.pair.from && x.to === props.pair.to,
  );
  const [chosen, setChosen] = useState<number | 'other'>(
    suggestedIndex >= 0 ? suggestedIndex : 'other',
  );
  const [other, setOther] = useState<Pair>(() =>
    suggestedIndex >= 0 ? firstOther(view, props.memberId) : props.pair,
  );
  // Each time it opens, it starts from the payment Settle up shows.
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) {
      setChosen(suggestedIndex >= 0 ? suggestedIndex : 'other');
      setOther(suggestedIndex >= 0 ? firstOther(view, props.memberId) : props.pair);
    }
  }
  const picked = chosen === 'other' ? other : (view.transfers[chosen] ?? other);
  const samePerson = picked.from === picked.to;
  const role = (x: Pair) =>
    x.from === props.memberId ? s.youPay : x.to === props.memberId ? s.paysYou : null;

  return (
    <section aria-labelledby="screen-title" className="settle settle-pick" hidden={!props.open}>
      {props.open ? (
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
                  checked={chosen === i}
                  onChange={() => setChosen(i)}
                />
                <span className="settle-pick__text">
                  <span>{s.arrow(view.nameOf(x.from), view.nameOf(x.to))}</span>
                  {role(x) === null ? null : <span className="settle-pick__sub">{role(x)}</span>}
                </span>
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
              {s[side]}
            </label>
            <span className="settle-pick__select">
              <select
                id={`settle-${side}`}
                className="input"
                value={picked[side]}
                onChange={(e) => {
                  setOther({ ...picked, [side]: e.target.value });
                  setChosen('other');
                }}
              >
                {view.rows.map((row) => (
                  <option key={row.memberId} value={row.memberId}>
                    {row.name}
                  </option>
                ))}
              </select>
            </span>
          </div>
        ))}
      </div>
      <p className="field__hint">{s.pickOtherHint}</p>
      {samePerson ? (
        <p role="alert" className="field__error">
          {s.sameMember}
        </p>
      ) : null}

      <WithPayment currency={props.currency} onCurrency={props.onCurrency} photos={props.photos} />

      <div className="form-actions">
        <button
          type="button"
          className="button button--block"
          disabled={samePerson}
          onClick={() => props.onUse(picked)}
        >
          {s.usePayment}
        </button>
      </div>
    </section>
  );
}

/** "With the payment": a photo, and the currency it was paid in (board SettleUpPick). */
function WithPayment(props: {
  currency: string;
  onCurrency: (code: string) => void;
  photos: ReactNode;
}) {
  const s = t.balances.settle;
  const [photosOpen, setPhotosOpen] = useState(false);
  return (
    <>
      <h2 className="settle-pick__head">{s.pickWith}</h2>
      <div className="settle-pick__card">
        <button
          type="button"
          className="settle-pick__row settle-pick__row--button"
          aria-expanded={photosOpen}
          onClick={() => setPhotosOpen(!photosOpen)}
        >
          <span className="settle-pick__text">
            <span>{s.addPhoto}</span>
            <span className="settle-pick__sub">{s.addPhotoHint}</span>
          </span>
          <CameraIcon className="icon" />
        </button>
        <div hidden={!photosOpen} className="settle-pick__photos">
          {props.photos}
        </div>
        <div className="settle-pick__row">
          <span className="settle-pick__text">
            <span id="settle-pick-currency">{s.otherCurrency}</span>
            <span className="settle-pick__sub">{s.otherCurrencyHint}</span>
          </span>
          <CurrencyPicker
            id="settle-pick-currency-button"
            pill
            value={props.currency}
            onChange={props.onCurrency}
          />
        </div>
      </div>
    </>
  );
}

/** "Or record another payment" starts from me paying the first other member. */
function firstOther(view: BalanceView, memberId: string): Pair {
  const ids = view.rows.map((r) => r.memberId);
  const from = ids.includes(memberId) ? memberId : (ids[0] ?? '');
  return { from, to: ids.find((id) => id !== from) ?? '' };
}
