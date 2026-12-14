import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRightIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { amountToInputText, formatWithBase } from '../../features/currency/format';
import { saveSettlement } from '../../features/settlements/actions';
import { readAmount, type PaymentItem } from '../../features/settlements/model';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { AmountField, amountError, type GroupView } from './shared';

/** Payments on the home screen before the "All payments" link. */
const RECENT_PAYMENTS = 3;

/** "Ben paid Ana £25.00", in the payment's currency with the group amount. */
function lineOf(p: PaymentItem, baseCurrency: string): string {
  const { amount, currency, base_amount: base } = p.record.data;
  return t.balances.paymentLine(p.fromName, p.toName, formatWithBase(amount, currency, base, baseCurrency));
}

function dateOf(p: PaymentItem, today: string) {
  return (
    <>
      {formatShortDate(p.record.data.settled_date, today)}
      {p.provisional ? <ProvisionalMark /> : null}
    </>
  );
}

/** Compact rows that open the payment; `fromAll` brings Back to the full list. */
function PaymentRows({ g, payments, fromAll }: { g: GroupView; payments: PaymentItem[]; fromAll?: boolean }) {
  return (
    <ul className="payment-list">
      {payments.map((p) => {
        const line = lineOf(p, g.view.currency);
        return (
          <li key={p.record.id}>
            <Link
              className="payment-row"
              to={`/group?payment=${encodeURIComponent(p.record.id)}`}
              state={fromAll ? { from: 'all' } : {}}
              aria-label={t.balances.openPayment(line)}
            >
              <span className="payment-row__line">{line}</span>
              <span className="payment-row__date">{dateOf(p, g.today)}</span>
              <ChevronRightIcon className="payment-row__chevron" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The latest three payments on the home screen, then a link to all of them. */
export function PaymentList({ g }: { g: GroupView }) {
  const { payments } = g.view;
  if (payments.length === 0) return null;
  return (
    <section aria-labelledby="payments-title" className="balances__section">
      <h2 id="payments-title">{t.common.payments}</h2>
      <PaymentRows g={g} payments={payments.slice(0, RECENT_PAYMENTS)} />
      {payments.length > RECENT_PAYMENTS ? (
        <Link className="button button--secondary button--block" to="/group?payments=all">
          {t.balances.allPayments(payments.length)}
        </Link>
      ) : null}
    </section>
  );
}

/** Every payment, newest first. */
export function PaymentsAll({ g }: { g: GroupView }) {
  return (
    <section aria-labelledby="screen-title" className="balances">
      <PageHeader title={t.common.payments} backTo="/group" backLabel={t.common.backToBalances} />
      {g.view.payments.length === 0 ? (
        <p className="field__hint">{t.balances.noPayments}</p>
      ) : (
        <PaymentRows g={g} payments={g.view.payments} fromAll />
      )}
    </section>
  );
}

/** One payment: who paid whom, the date, photos, and Edit and Delete with a confirm. */
export function PaymentDetail({ g, id }: { g: GroupView; id: string }) {
  const s = t.balances;
  const fromAll = (useLocation().state as { from?: string } | null)?.from === 'all';
  const back = fromAll ? '/group?payments=all' : '/group';
  const payment = g.view.payments.find((p) => p.record.id === id);
  return (
    <section aria-labelledby="screen-title" className="balances payment-detail">
      <PageHeader
        title={t.common.payment}
        backTo={back}
        backLabel={fromAll ? s.paymentsBack : t.common.backToBalances}
      />
      {payment === undefined ? (
        <p className="notice">{s.paymentMissing}</p>
      ) : (
        <PaymentBody g={g} payment={payment} back={back} />
      )}
    </section>
  );
}

function PaymentBody({ g, payment, back }: { g: GroupView; payment: PaymentItem; back: string }) {
  const s = t.balances;
  const c = t.common;
  const navigate = useNavigate();
  const { record } = payment;
  const { currency } = record.data;
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [text, setText] = useState('');
  const [showError, setShowError] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const line = lineOf(payment, g.view.currency);
  const amount = readAmount(text, currency);
  const fieldId = `payment-amount-${record.id}`;

  async function run(change: Parameters<typeof saveSettlement>[1], done: () => void) {
    setBusy(true);
    setFailed(false);
    try {
      await saveSettlement(g.who, change);
      done();
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }

  function save() {
    if (amount.minor === null) {
      setShowError(true);
      document.getElementById(fieldId)?.focus();
      return;
    }
    void run({ kind: 'updated', record, amount: amount.minor }, () => setMode('view'));
  }

  return (
    <div className="stack">
      <div className="card payment-detail__summary">
        <p className="payment-detail__line">{line}</p>
        <p className="payment-row__date">{dateOf(payment, g.today)}</p>
      </div>
      <PhotoSection
        groupId={g.who.groupId}
        memberId={g.who.memberId}
        state={g.state}
        ownerType="settlement"
        ownerId={record.id}
      />
      {mode === 'view' ? (
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            aria-label={s.editLabel(line)}
            onClick={() => {
              setText(amountToInputText(record.data.amount, currency));
              setShowError(false);
              setFailed(false);
              setMode('edit');
            }}
          >
            {c.edit}
          </button>
          <button
            type="button"
            className="button button--danger"
            aria-label={s.deleteLabel(line)}
            onClick={() => {
              setFailed(false);
              setMode('delete');
            }}
          >
            {c.delete}
          </button>
        </div>
      ) : null}
      {mode === 'edit' ? (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <AmountField
            id={fieldId}
            label={c.amount}
            value={text}
            currency={currency}
            onChange={(value) => {
              setText(value);
              setShowError(true);
            }}
            error={showError ? amountError(amount.problem, currency) : null}
          />
          <div className="button-row">
            <button type="submit" className="button" disabled={busy}>
              {c.save}
            </button>
            <button type="button" className="button button--secondary" onClick={() => setMode('view')}>
              {c.cancel}
            </button>
          </div>
        </form>
      ) : null}
      {mode === 'delete' ? (
        <div className="confirm" role="group" aria-label={s.deleteTitle}>
          <p className="confirm__title">{s.deleteTitle}</p>
          <p className="field__hint">{s.deleteBody}</p>
          <div className="button-row">
            <button type="button" className="button button--secondary" onClick={() => setMode('view')}>
              {c.keepIt}
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void run({ kind: 'deleted', record }, () => void navigate(back, { replace: true }))}
            >
              {s.deleteConfirm}
            </button>
          </div>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="field__error">
          {c.changeNotSaved}
        </p>
      ) : null}
    </div>
  );
}
