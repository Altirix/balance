import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useParams } from '../../app/router';
import { Card, Row, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { DateRow } from '../../components/form/DetailsCard';
import { MoneyField } from '../../components/form/fields';
import { amountError } from '../../features/settlements/payment-form';
import { ChevronRightIcon, TrashIcon } from '../../components/icons';
import { LoadingScreen } from '../../components/LoadingScreen';
import { MemberAvatar } from '../../components/MemberAvatar';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { amountToInputText, currencySymbol, formatWithBase } from '../../components/money';
import { notSaved, useSubmit } from '../../components/useSubmit';
import { readOrigin, useGoUp } from '../../app/up';
import { saveSettlement } from '../../features/settlements/actions';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { readAmount, type PaymentItem } from '../../features/settlements/model';
import { formatShortDate, shortDatesFor } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { ALL_PAYMENTS } from './shared';
import '../../styles/details-card.css';
import '../../styles/reach-row.css';

const s = t.balances;
const c = t.common;
/** Payments on the home screen before the "All payments" link. */
const RECENT_PAYMENTS = 3;
const AMOUNT_ID = 'payment-amount';

/** "Ben paid Ana £25.00", in the payment's currency with the group amount. */
function lineOf(p: PaymentItem, baseCurrency: string): string {
  const { amount, currency, base_amount: base } = p.record.data;
  return s.paymentLine(p.fromName, p.toName, formatWithBase(amount, currency, base, baseCurrency));
}

const dateOf = (p: PaymentItem, day: (isoDate: string) => string) => (
  <>
    {day(p.record.data.settled_date)}
    {p.provisional ? <ProvisionalMark /> : null}
  </>
);

/** The latest payments on the home screen as rows that open them, then a link to all of them. */
export function PaymentList({ g }: { g: GroupView }) {
  const { payments } = g.view;
  if (payments.length === 0) return null;
  const recent = payments.slice(0, RECENT_PAYMENTS);
  // The rows' dates show the year on all or none of them.
  const day = shortDatesFor(
    recent.map((p) => p.record.data.settled_date),
    g.today,
  );
  return (
    <>
      <Card id="payments-title" title={c.payments}>
        <ul className="payment-list">
          {recent.map((p) => {
            const line = lineOf(p, g.view.currency);
            return (
              <li key={p.record.id}>
                <Link
                  className="reach-row payment-row"
                  to={`/group?payment=${encodeURIComponent(p.record.id)}`}
                  aria-label={s.openPayment(line)}
                >
                  <MemberAvatar
                    name={p.fromName}
                    index={g.tones.get(p.record.data.from_member_id) ?? 0}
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
      </Card>
      {payments.length > RECENT_PAYMENTS ? (
        <Link className="button button--secondary button--block" {...ALL_PAYMENTS}>
          {s.allPayments(payments.length)}
        </Link>
      ) : null}
    </>
  );
}

/**
 * One payment, laid out like Edit expense (board PaymentDetail): the trash in the header, the
 * amount big and centred, a Details card (From, To, Date), photos, and Save changes in the footer.
 * Back goes to Balances, to the screen that opened it, or (`fromExpenses`, the side panel beside
 * the Expenses list on a wide window) to the list.
 */
export function PaymentDetail({
  g,
  id,
  fromExpenses = false,
}: {
  g: GroupView;
  id: string;
  fromExpenses?: boolean;
}) {
  const fromElsewhere = readOrigin(useLocation().state) !== null;
  const payment = g.view.payments.find((p) => p.record.id === id);
  const line = payment === undefined ? '' : lineOf(payment, g.view.currency);
  return (
    <section aria-labelledby="screen-title" className="balances payment-detail">
      <PageHeader
        title={c.payment}
        backTo={fromExpenses ? '/expenses' : '/group'}
        backLabel={fromExpenses ? c.backToExpenses : fromElsewhere ? c.back : c.backToBalances}
        action={
          payment === undefined ? undefined : <DeletePayment g={g} payment={payment} line={line} />
        }
      />
      {payment === undefined ? (
        <Notice>{s.paymentMissing}</Notice>
      ) : (
        <PaymentBody g={g} payment={payment} line={line} />
      )}
    </section>
  );
}

function PaymentBody({ g, payment, line }: { g: GroupView; payment: PaymentItem; line: string }) {
  const goUp = useGoUp('/group');
  const { record } = payment;
  const { data } = record;
  const [text, setText] = useState(() => amountToInputText(data.amount, data.currency));
  const [date, setDate] = useState(data.settled_date);
  const amount = readAmount(text, data.currency);
  const saving = useSubmit(notSaved, () => {
    const minor = amount.minor;
    if (minor === null) return AMOUNT_ID;
    return async () => {
      if (minor !== data.amount || date !== data.settled_date) {
        await saveSettlement(g.who, { kind: 'updated', record, amount: minor, date });
      }
      goUp();
    };
  });
  const who = (name: string, memberId: string) => (
    <span className="payment-detail__who">
      <MemberAvatar name={name} index={g.tones.get(memberId) ?? 0} size="mini" />
      {name}
    </span>
  );
  return (
    <form className="stack" noValidate onSubmit={saving.onSubmit}>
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
          error={saving.attempted ? amountError(amount.problem, data.currency) : null}
        />
      </div>
      <Card id="payment-details-title" title={t.expenses.form.details}>
        <Rows>
          <Row label={c.from}>{who(payment.fromName, data.from_member_id)}</Row>
          <Row label={c.to}>{who(payment.toName, data.to_member_id)}</Row>
          {/* The rate of a payment in another currency is the one of its day, so its day stays. */}
          {data.currency === g.view.currency ? (
            <DateRow
              id="payment-date"
              label={c.date}
              date={date}
              error={null}
              today={g.today}
              state={g.state}
              onDate={setDate}
            />
          ) : (
            <Row label={c.date}>
              <span className="details-card__value">
                {dateOf(payment, (d) => formatShortDate(d, g.today))}
              </span>
            </Row>
          )}
        </Rows>
      </Card>
      <PhotoSection
        groupId={g.who.groupId}
        memberId={g.who.memberId}
        state={g.state}
        ownerType="settlement"
        ownerId={record.id}
      />
      <div className="form-actions">
        {saving.problem ? (
          <p id="save-summary" role="alert" className="text-meta form-actions__problem">
            {c.changeNotSaved}
          </p>
        ) : (
          <p id="save-summary" className="text-meta form-actions__summary">
            {line}
          </p>
        )}
        <button
          type="submit"
          className="button button--block"
          disabled={saving.busy}
          aria-describedby="save-summary"
        >
          {saving.busy ? c.saving : saving.problem ? c.tryAgain : t.expenses.form.saveChanges}
        </button>
      </div>
    </form>
  );
}

/** The trash in the header and its confirm sheet (board PaymentDelete). */
function DeletePayment({ g, payment, line }: { g: GroupView; payment: PaymentItem; line: string }) {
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

/**
 * A payment opened from the Expenses list (`/expenses/payments/:paymentId`): on a wide window the
 * side panel beside the list, like an expense (features/layout/panels.ts).
 */
export function ExpensesPayment() {
  const g = useGroupView();
  const { paymentId } = useParams<'paymentId'>();
  if (g === null) return <LoadingScreen title={c.payment} text={s.loading} />;
  return <PaymentDetail g={g} id={paymentId ?? ''} fromExpenses />;
}
