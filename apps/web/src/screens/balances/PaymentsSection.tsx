import { useRef, useState } from 'react';
import type { SettlementRecord } from '@balance/core';
import { formatShortDate } from '../../group/format';
import {
  editSettlementAmount,
  removeSettlement,
  type ActionScope,
} from '../../features/settlements/actions';
import { formatWithBase } from '../../features/currency/format';
import { amountFieldText, parseAmountField } from '../../features/settlements/money';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import type { PaymentItem } from '../../features/settlements/view';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { AmountField } from './AmountField';
import { amountError } from './amount-error';

interface PaymentsSectionProps {
  payments: readonly PaymentItem[];
  currency: string;
  today: string;
  scope: ActionScope;
}

type Mode = 'view' | 'edit' | 'delete';

/** Settlements in history: who paid whom, amount, date. Edit the amount or delete (with confirm). */
export function PaymentsSection({ payments, currency, today, scope }: PaymentsSectionProps) {
  const s = t.balances;
  return (
    <section aria-labelledby="payments-title" className="balances__section">
      <h2 id="payments-title">{s.paymentsTitle}</h2>
      {payments.length === 0 ? (
        <p className="field__hint">{s.noPayments}</p>
      ) : (
        <ul className="payment-list">
          {payments.map((payment) => (
            <PaymentRow
              key={payment.record.id}
              payment={payment}
              currency={currency}
              today={today}
              scope={scope}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

interface PaymentRowProps {
  payment: PaymentItem;
  currency: string;
  today: string;
  scope: ActionScope;
}

function PaymentRow({ payment, currency: baseCurrency, today, scope }: PaymentRowProps) {
  const s = t.balances;
  // The payment may be in another currency than the group currency (F04).
  const currency = payment.currency;
  const [mode, setMode] = useState<Mode>('view');
  const [text, setText] = useState('');
  const [showError, setShowError] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const record: SettlementRecord = payment.record;
  const line = s.paymentLine(
    payment.fromName,
    payment.toName,
    formatWithBase(payment.amount, currency, payment.baseAmount, baseCurrency),
  );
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
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <li className="payment-row">
      <div className="payment-row__main">
        <span className="payment-row__line">{line}</span>
        <span className="payment-row__date">
          {formatShortDate(payment.date, today)}
          {payment.provisional ? <ProvisionalMark /> : null}
        </span>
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
            {s.edit}
          </button>
          <button
            type="button"
            className="button button--secondary"
            aria-label={s.deleteLabel(line)}
            onClick={() => {
              setFailed(false);
              setMode('delete');
            }}
          >
            {s.delete}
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
            label={s.editAmount}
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
              {s.save}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setMode('view')}
            >
              {s.cancel}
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
              {s.deleteKeep}
            </button>
            <button
              type="button"
              className="button"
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
          {s.saveFailed}
        </p>
      ) : null}
    </li>
  );
}
