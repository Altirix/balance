import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Notice } from '../../components/Notice';
import { createPortal } from 'react-dom';
import { Card, Row, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Link, useLocation, useParams } from '../../app/router';
import { readOrigin, useGoUp } from '../../features/navigation/up';
import { ChevronRightIcon, TrashIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { MemberAvatar } from '../../components/MemberAvatar';
import { memberTones } from '../../group/local';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { amountToInputText, currencySymbol, formatWithBase } from '../../features/currency/format';
import { saveSettlement } from '../../features/settlements/actions';
import { readAmount, type PaymentItem } from '../../features/settlements/model';
import { formatShortDate, shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { DateRow } from '../expenses/DetailsCard';
import { MoneyField } from '../expenses/fields';
import { ALL_PAYMENTS, amountError, useGroupView, type GroupView } from './shared';
import '../../styles/details-card.css';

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
 * One payment, laid out like Edit expense (board PaymentDetail): the trash in the header, the
 * amount big and centred, a Details card (From, To, Date), photos, and Save changes in the footer.
 * Back goes to Balances, or to the screen that opened it (an Expenses row or search).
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
  const line = payment === undefined ? '' : lineOf(payment, g.view.currency);
  const header = (action?: ReactNode) => (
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
      action={action}
    />
  );
  return (
    <section aria-labelledby="screen-title" className="balances payment-detail">
      {payment === undefined ? (
        <>
          {header()}
          <Notice>{s.paymentMissing}</Notice>
        </>
      ) : (
        <>
          {header(<DeletePayment g={g} payment={payment} line={line} />)}
          <PaymentBody g={g} payment={payment} line={line} />
        </>
      )}
    </section>
  );
}

function PaymentBody({ g, payment, line }: { g: GroupView; payment: PaymentItem; line: string }) {
  const c = t.common;
  const goUp = useGoUp('/group');
  const { record } = payment;
  const { data } = record;
  const [text, setText] = useState(() => amountToInputText(data.amount, data.currency));
  const [date, setDate] = useState(data.settled_date);
  const [attempted, setAttempted] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle');
  const amount = readAmount(text, data.currency);

  async function save(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (amount.minor === null) {
      document.getElementById(AMOUNT_ID)?.focus();
      return;
    }
    if (amount.minor === data.amount && date === data.settled_date) return goUp();
    setStatus('saving');
    try {
      await saveSettlement(g.who, { kind: 'updated', record, amount: amount.minor, date });
      goUp();
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      <form className="stack" noValidate onSubmit={(e) => void save(e)}>
        <div className="amount-hero">
          <MoneyField
            id={AMOUNT_ID}
            hero
            label={c.amount}
            unit=""
            prefix={currencySymbol(data.currency)}
            placeholder="0.00"
            value={text}
            onChange={setText}
            error={attempted ? amountError(amount.problem, data.currency) : null}
          />
        </div>
        <PaymentDetailsCard
          payment={payment}
          currency={g.view.currency}
          today={g.today}
          tones={memberTones(g.state)}
        >
          <DateRow
            id="payment-date"
            label={c.date}
            date={date}
            error={null}
            today={g.today}
            state={g.state}
            onDate={setDate}
          />
        </PaymentDetailsCard>
        <PhotoSection
          groupId={g.who.groupId}
          memberId={g.who.memberId}
          state={g.state}
          ownerType="settlement"
          ownerId={record.id}
        />
        <div className="form-actions">
          {status === 'failed' ? (
            <p id="save-summary" role="alert" className="form-actions__problem">
              {c.changeNotSaved}
            </p>
          ) : (
            <p id="save-summary" className="form-actions__summary">
              {line}
            </p>
          )}
          <button
            type="submit"
            className="button button--block"
            disabled={status === 'saving'}
            aria-describedby="save-summary"
          >
            {status === 'saving'
              ? c.saving
              : status === 'failed'
                ? c.tryAgain
                : t.expenses.form.saveChanges}
          </button>
        </div>
      </form>
    </>
  );
}

const AMOUNT_ID = 'payment-amount';

/** From and To with their avatars, and the Date (board PaymentDetail). */
function PaymentDetailsCard(props: {
  payment: PaymentItem;
  /** The group currency and today, for the fixed date of a payment in another currency. */
  currency: string;
  today: string;
  tones: ReadonlyMap<string, number>;
  children: ReactNode;
}) {
  const { payment, tones } = props;
  const { data } = payment.record;
  const c = t.common;
  // The rate of a payment in another currency is the one of its day, so its day stays; the
  // children are the Date row of a payment in the group currency.
  const dateFixed = data.currency !== props.currency;
  return (
    <Card id="payment-details-title" title={t.expenses.form.details}>
      <Rows>
        <Row label={c.from}>
          <Who name={payment.fromName} tone={tones.get(data.from_member_id) ?? 0} />
        </Row>
        <Row label={c.to}>
          <Who name={payment.toName} tone={tones.get(data.to_member_id) ?? 0} />
        </Row>
        {dateFixed ? (
          <Row label={c.date}>
            <span className="details-card__value">
              {dateOf(payment, (d) => formatShortDate(d, props.today))}
            </span>
          </Row>
        ) : (
          props.children
        )}
      </Rows>
    </Card>
  );
}

/** The trash in the header and its confirm sheet (board PaymentDelete). */
function DeletePayment({ g, payment, line }: { g: GroupView; payment: PaymentItem; line: string }) {
  const s = t.balances;
  const c = t.common;
  const goUp = useGoUp('/group');
  const [open, setOpen] = useState(false);
  const trash = useRef<HTMLButtonElement>(null);
  const { record } = payment;
  return (
    <>
      <button
        ref={trash}
        type="button"
        className="icon-button icon-button--framed header-delete"
        aria-label={s.deletePayment}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <TrashIcon className="icon" />
      </button>
      {open
        ? createPortal(
            <ConfirmSheet
              title={s.deleteTitle}
              closeLabel={c.keepIt}
              name={line}
              meta={formatShortDate(record.data.settled_date, g.today)}
              yes={s.deleteConfirm}
              yesIcon={<TrashIcon className="icon" />}
              failed={c.changeNotSaved}
              returnRef={trash}
              onClose={() => setOpen(false)}
              onYes={async () => {
                await saveSettlement(g.who, { kind: 'deleted', record });
                goUp();
              }}
            >
              {s.deleteBody}
            </ConfirmSheet>,
            document.body,
          )
        : null}
    </>
  );
}

/** A member on the Details card: their avatar and name. */
function Who({ name, tone }: { name: string; tone: number }) {
  return (
    <span className="payment-detail__who">
      <MemberAvatar name={name} index={tone} size="mini" />
      {name}
    </span>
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
