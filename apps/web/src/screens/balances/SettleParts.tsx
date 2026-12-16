import { useId } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import type { ProjectionState } from '@balance/core';
import { CheckIcon, CloseIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { formatAmount } from '../../features/settlements/money';
import type { BalanceView } from '../../features/settlements/view';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import type { PaymentPreview } from './payment-form';
import '../../styles/delete-sheet.css';

/*
 * The states of Settle up from the edge-case boards: everyone settled with the last payment
 * (SettleUpSettled), more than owed (SettleUpOver, SettleUpOverConfirm), and a failed save
 * (SettleUpFailed).
 */

/** Who the payment overpays and by how much, in the group currency; null when it does not. */
export function overOf(
  preview: PaymentPreview,
  amount: number,
  payer: string,
  receiver: string,
): { who: 'to' | 'from'; id: string; owed: number; more: number; after: number } | null {
  const { overpayment } = preview;
  if (overpayment.toOverpaid) {
    const owed = Math.max(preview.toOwed, 0);
    return { who: 'to', id: receiver, owed, more: amount - owed, after: -preview.toAfter };
  }
  if (overpayment.fromOverpays) {
    const owed = Math.max(preview.fromOwes, 0);
    return { who: 'from', id: payer, owed, more: amount - owed, after: preview.fromAfter };
  }
  return null;
}

type Over = NonNullable<ReturnType<typeof overOf>>;

/** "Ines is owed €188.01. This is €11.99 more." in amber under the amount (board SettleUpOver). */
export function OverPill({ over, view }: { over: Over; view: BalanceView }) {
  const s = t.balances.settle;
  const money = (n: number) => formatAmount(n, view.currency);
  const name = view.nameOf(over.id);
  const text =
    over.who === 'to'
      ? over.owed > 0
        ? s.overToPill(name, money(over.owed), money(over.more))
        : s.overToZeroPill(name, money(over.more))
      : over.owed > 0
        ? s.overFromPill(name, money(over.owed), money(over.more))
        : s.overFromZeroPill(name, money(over.more));
  return (
    <p className="settle__over" role="status">
      {text}
    </p>
  );
}

/** "Pay more than owed?": asked once before an overpayment is saved (board SettleUpOverConfirm). */
export function OverSheet(props: {
  over: Over;
  view: BalanceView;
  payer: string;
  receiver: string;
  /** The amount as paid: "€200.00", or "$218.07 (€200.00)" in another currency. */
  amount: string;
  busy: boolean;
  onClose: () => void;
  onYes: () => void;
}) {
  const s = t.balances.settle;
  const uid = useId();
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, props.busy);
  const { over, view } = props;
  const money = (n: number) => formatAmount(n, view.currency);
  const name = view.nameOf(over.id);
  const body =
    over.who === 'to'
      ? s.overSheetTo(name, money(over.owed), money(over.after))
      : s.overSheetFrom(name, money(over.owed), money(over.after));
  return createPortal(
    <div
      className="cat-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !props.busy) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-body`}
        className="cat-sheet delete-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="cat-sheet__grab" aria-hidden="true" />
        <div className="cat-sheet__head">
          <h2 id={`${uid}-title`} className="cat-sheet__title">
            {s.overSheetTitle}
          </h2>
          <button
            ref={keepRef}
            type="button"
            className="icon-button"
            aria-label={s.overSheetClose}
            disabled={props.busy}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <div className="delete-sheet__card">
          <span className="delete-sheet__text settle__sheet-pair">
            {s.arrow(view.nameOf(props.payer), view.nameOf(props.receiver))}
          </span>
          <span className="delete-sheet__amount">{props.amount}</span>
        </div>
        <p id={`${uid}-body`} className="delete-sheet__body">
          {body}
        </p>
        <button
          type="button"
          className="button button--block delete-sheet__yes"
          disabled={props.busy}
          onClick={props.onYes}
        >
          <CheckIcon className="icon" />
          {s.overSheetYes(props.amount)}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** The newest payment that is not deleted, for "Last payment" (board SettleUpSettled). */
function lastPaymentOf(state: ProjectionState) {
  let last: ProjectionState['settlements'][string] | null = null;
  for (const record of Object.values(state.settlements)) {
    if (record.deleted) continue;
    if (last === null || record.data.settled_date > last.data.settled_date) last = record;
  }
  return last;
}

/** Everyone is settled: the check, the line, the last payment, and View payments. */
export function SettledState(props: { state: ProjectionState; view: BalanceView; today: string }) {
  const s = t.balances.settle;
  const last = lastPaymentOf(props.state);
  const { nameOf } = props.view;
  return (
    <>
      <div className="settled-hero" role="status">
        <span className="settled-hero__icon" aria-hidden="true">
          <CheckIcon className="icon" />
        </span>
        <p className="settled-hero__title">{s.settledTitle}</p>
        <p className="settled-hero__body">{s.settledBody}</p>
      </div>
      {last === null ? null : (
        <section className="settled-last" aria-labelledby="settled-last-title">
          <h2 id="settled-last-title" className="settled-last__title">
            {s.lastPayment}
          </h2>
          <p className="settled-last__row">
            <span>
              {s.lastPaymentLine(
                nameOf(last.data.from_member_id),
                nameOf(last.data.to_member_id),
                formatShortDate(last.data.settled_date, props.today),
              )}
            </span>
            <span className="settled-last__amount">
              {formatAmount(last.data.base_amount, props.view.currency)}
            </span>
          </p>
        </section>
      )}
      <div className="form-actions">
        <Link className="button button--secondary button--block" to="/group?payments=all">
          {s.viewPayments}
        </Link>
      </div>
    </>
  );
}
