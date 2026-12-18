import { useState } from 'react';
import { Card } from '../../components/Card';
import { Link, useLocation, useParams } from '../../app/router';
import { readOrigin, useGoUp } from '../../features/navigation/up';
import { ChevronRightIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { MemberAvatar } from '../../components/MemberAvatar';
import { memberTones } from '../../group/local';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { amountToInputText, formatWithBase } from '../../features/currency/format';
import { saveSettlement } from '../../features/settlements/actions';
import { readAmount, type PaymentItem } from '../../features/settlements/model';
import { formatShortDate, shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { ALL_PAYMENTS, AmountField, amountError, useGroupView, type GroupView } from './shared';
import { FieldError } from '../../components/Notice';

/** Payments on the home screen before the "All payments" link. */
const RECENT_PAYMENTS = 3;

/** "Ben paid Ana £25.00", in the payment's currency with the group amount. */
function lineOf(p: PaymentItem, baseCurrency: string): string {
  const { amount, currency, base_amount: base } = p.record.data;
  return t.balances.paymentLine(
    p.fromName,
    p.toName,
    formatWithBase(amount, currency, base, baseCurrency),
  );
}

function dateOf(p: PaymentItem, day: (isoDate: string) => string) {
  return (
    <>
      {day(p.record.data.settled_date)}
      {p.provisional ? <ProvisionalMark /> : null}
    </>
  );
}

/** Compact rows with the payer's avatar that open the payment. */
function PaymentRows({ g, payments }: { g: GroupView; payments: PaymentItem[] }) {
  // The rows' dates show the year on all or none of them.
  const day = shortDatesFor(
    payments.map((p) => p.record.data.settled_date),
    g.today,
  );
  const tones = memberTones(g.state);
  return (
    <ul className="payment-list">
      {payments.map((p) => {
        const line = lineOf(p, g.view.currency);
        return (
          <li key={p.record.id}>
            <Link
              className="payment-row"
              to={`/group?payment=${encodeURIComponent(p.record.id)}`}
              aria-label={t.balances.openPayment(line)}
            >
              <MemberAvatar
                name={p.fromName}
                index={tones.get(p.record.data.from_member_id) ?? 0}
                size="row"
                className="payment-row__avatar"
              />
              <span className="payment-row__line">{line}</span>
              <span className="payment-row__date">{dateOf(p, day)}</span>
              <ChevronRightIcon className="payment-row__chevron" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The latest three payments on the home screen, then a link to all of them in Expenses. */
export function PaymentList({ g }: { g: GroupView }) {
  const { payments } = g.view;
  if (payments.length === 0) return null;
  return (
    <>
      <Card id="payments-title" title={t.common.payments}>
        <PaymentRows g={g} payments={payments.slice(0, RECENT_PAYMENTS)} />
      </Card>
      {payments.length > RECENT_PAYMENTS ? (
        <Link className="button button--secondary button--block" {...ALL_PAYMENTS}>
          {t.balances.allPayments(payments.length)}
        </Link>
      ) : null}
    </>
  );
}

/**
 * One payment: who paid whom, the date, photos, and Edit and Delete with a confirm. Back goes to
 * Balances, or to the screen that opened it (an Expenses row or search).
 */
export function PaymentDetail({
  g,
  id,
  fromExpenses = false,
}: {
  g: GroupView;
  id: string;
  /** Opened in the side panel beside the Expenses list on a wide window: its parent is the list. */
  fromExpenses?: boolean;
}) {
  const s = t.balances;
  const fromElsewhere = readOrigin(useLocation().state) !== null;
  const payment = g.view.payments.find((p) => p.record.id === id);
  return (
    <section aria-labelledby="screen-title" className="balances payment-detail">
      <PageHeader
        title={t.common.payment}
        backTo={fromExpenses ? '/expenses' : '/group'}
        backLabel={
          fromExpenses
            ? t.common.backToExpenses
            : fromElsewhere
              ? t.common.back
              : t.common.backToBalances
        }
      />
      {payment === undefined ? (
        <p className="notice">{s.paymentMissing}</p>
      ) : (
        <PaymentBody g={g} payment={payment} />
      )}
    </section>
  );
}

function PaymentBody({ g, payment }: { g: GroupView; payment: PaymentItem }) {
  const s = t.balances;
  const c = t.common;
  const goUp = useGoUp('/group');
  const { record } = payment;
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const line = lineOf(payment, g.view.currency);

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

  return (
    <div className="stack">
      <div className="card payment-detail__summary">
        <p className="payment-detail__line">{line}</p>
        <p className="payment-detail__date">
          {dateOf(payment, (d) => formatShortDate(d, g.today))}
        </p>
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
        <EditAmount
          payment={payment}
          busy={busy}
          onSave={(amount) => void run({ kind: 'updated', record, amount }, () => setMode('view'))}
          onCancel={() => setMode('view')}
        />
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
              {c.keepIt}
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void run({ kind: 'deleted', record }, goUp)}
            >
              {s.deleteConfirm}
            </button>
          </div>
        </div>
      ) : null}
      <FieldError>{failed && c.changeNotSaved}</FieldError>
    </div>
  );
}

/** The amount of a payment, in its own currency (F04), with Save and Cancel. */
function EditAmount(props: {
  payment: PaymentItem;
  busy: boolean;
  onSave: (amount: number) => void;
  onCancel: () => void;
}) {
  const { id, data } = props.payment.record;
  const [text, setText] = useState(() => amountToInputText(data.amount, data.currency));
  const [showError, setShowError] = useState(false);
  const amount = readAmount(text, data.currency);
  const fieldId = `payment-amount-${id}`;
  return (
    <form
      className="stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (amount.minor !== null) return props.onSave(amount.minor);
        setShowError(true);
        document.getElementById(fieldId)?.focus();
      }}
    >
      <AmountField
        id={fieldId}
        label={t.common.amount}
        value={text}
        currency={data.currency}
        onChange={(value) => {
          setText(value);
          setShowError(true);
        }}
        error={showError ? amountError(amount.problem, data.currency) : null}
      />
      <div className="button-row">
        <button type="submit" className="button" disabled={props.busy}>
          {t.common.save}
        </button>
        <button type="button" className="button button--secondary" onClick={props.onCancel}>
          {t.common.cancel}
        </button>
      </div>
    </form>
  );
}

/**
 * A payment opened from the Expenses list (`/expenses/payments/:paymentId`): on a wide window the
 * side panel beside the list, like an expense (features/layout/panels.ts).
 */
export function ExpensesPayment() {
  const g = useGroupView();
  const { paymentId } = useParams<'paymentId'>();
  if (g === null) return <LoadingScreen title={t.common.payment} text={t.balances.loading} />;
  return <PaymentDetail g={g} id={paymentId ?? ''} fromExpenses />;
}
