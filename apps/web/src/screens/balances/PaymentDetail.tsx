import { useRef, useState } from 'react';
import type { SettlementRecord } from '@balance/core';
import { useLocation, useNavigate } from '../../app/router';
import { formatShortDate } from '../../group/format';
import {
  editSettlementAmount,
  removeSettlement,
  type ActionScope,
} from '../../features/settlements/actions';
import { amountFieldText, parseAmountField } from '../../features/settlements/money';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import type { PaymentItem } from '../../features/settlements/view';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { AmountField } from './AmountField';
import { amountError } from './amount-error';
import { paymentLineOf } from './PaymentsSection';

interface PaymentDetailProps {
  /** Undefined when the payment is gone (deleted here or on another device). */
  payment: PaymentItem | undefined;
  currency: string;
  today: string;
  scope: ActionScope;
}

type Mode = 'view' | 'edit' | 'delete';

/** Route state of a payment link: the list it was opened from, so Back returns there. */
export interface PaymentLinkState {
  from?: 'all';
}

/** One payment: who paid whom, the date, photos, and Edit and Delete (with a confirm). */
export function PaymentDetail({ payment, currency, today, scope }: PaymentDetailProps) {
  const s = t.balances;
  const { state } = useLocation() as { state: PaymentLinkState | null };
  const back = state?.from === 'all' ? '/group?payments=all' : '/group';
  return (
    <section aria-labelledby="screen-title" className="balances payment-detail">
      <PageHeader
        title={t.common.payment}
        backTo={back}
        backLabel={state?.from === 'all' ? s.paymentsBack : t.common.backToBalances}
      />
      {payment === undefined ? (
        <p className="notice">{s.paymentMissing}</p>
      ) : (
        <PaymentBody
          payment={payment}
          baseCurrency={currency}
          today={today}
          scope={scope}
          back={back}
        />
      )}
    </section>
  );
}

interface PaymentBodyProps {
  payment: PaymentItem;
  baseCurrency: string;
  today: string;
  scope: ActionScope;
  back: string;
}

function PaymentBody({ payment, baseCurrency, today, scope, back }: PaymentBodyProps) {
  const s = t.balances;
  const navigate = useNavigate();
  // The payment may be in another currency than the group currency (F04).
  const currency = payment.currency;
  const [mode, setMode] = useState<Mode>('view');
  const [text, setText] = useState('');
  const [showError, setShowError] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const record: SettlementRecord = payment.record;
  const line = paymentLineOf(payment, baseCurrency);
  const result = parseAmountField(text, currency);
  const error = showError ? amountError(result, currency) : null;

  function startEdit() {
    setText(amountFieldText(payment.amount, currency));
    setShowError(false);
    setFailed(false);
    setMode('edit');
  }

  async function save() {
    if (!result.ok) {
      setShowError(true);
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await editSettlementAmount(scope, record, result.minor);
      setMode('view');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    setBusy(true);
    try {
      await removeSettlement(scope, record);
      // The payment is gone: go back to the list it was opened from.
      void navigate(back, { replace: true });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="card payment-detail__summary">
        <p className="payment-detail__line">{line}</p>
        <p className="payment-row__date">
          {formatShortDate(payment.date, today)}
          {payment.provisional ? <ProvisionalMark /> : null}
        </p>
      </div>
      <PhotoSection
        groupId={scope.groupId}
        memberId={scope.memberId}
        state={scope.state}
        ownerType="settlement"
        ownerId={record.id}
      />
      {mode === 'view' ? (
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            aria-label={s.editLabel(line)}
            onClick={startEdit}
          >
            {t.common.edit}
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
            {t.common.delete}
          </button>
        </div>
      ) : null}
      {mode === 'edit' ? (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <AmountField
            id={`payment-amount-${record.id}`}
            label={t.common.amount}
            value={text}
            currency={currency}
            onChange={(value) => {
              setText(value);
              setShowError(true);
            }}
            error={error}
            inputRef={inputRef}
          />
          <div className="button-row">
            <button type="submit" className="button" disabled={busy}>
              {t.common.save}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setMode('view')}
            >
              {t.common.cancel}
            </button>
          </div>
        </form>
      ) : null}
      {mode === 'delete' ? (
        <div className="confirm" role="group" aria-label={s.deleteTitle}>
          <p className="confirm__title">{s.deleteTitle}</p>
          <p className="field__hint">{s.deleteBody}</p>
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setMode('view')}
            >
              {t.common.keepIt}
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void confirmDelete()}
            >
              {s.deleteConfirm}
            </button>
          </div>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="field__error">
          {t.common.changeNotSaved}
        </p>
      ) : null}
    </div>
  );
}
