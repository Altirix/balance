import type { ReactNode } from 'react';
import { Link, useParams } from '../../app/router';
import {
  isOpenReceipt,
  refundOriginal,
  refundStatus,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { AmountHero, Money } from '../../components/AmountHero';
import { SectionLabel } from '../../components/Card';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { PencilIcon, UndoIcon } from '../../components/icons';
import { useRateDirection } from '../../features/currency/rate-direction';
import { ratePair, sourceText } from '../../features/currency/rate-text';
import { formatWithBase } from '../../features/currency/format';
import { formatAmount } from '../../features/expenses/format';
import { inactiveOnDate, initialOf, memberName } from '../../features/expenses/members';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { categoryDisplay, payerNamesOf } from '../../features/expenses/view';
import { billOfExpense, estimateBasis } from '../../features/recurring';
import { dateInZone } from '../../group/events';
import { formatShortDate, joinNames } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { ReceiptSummary } from '../receipt-assign/ReceiptSummary';
import { DeleteAction } from './DeleteAction';
import { RESTORE_LIST } from './ExpensesList';
import { NotFound } from './NotFound';
import { Avatar } from './fields';
import { RatePair } from './RatePair';

/**
 * Expense detail (board ExpenseDetail): the edit pencil, the title and the big amount, a card of
 * fields, the payers and shares, the linked refunds (D39), the receipt, the photos, and Refund and
 * Delete at the foot. A delete takes the live refunds with it, in the same step.
 */
export function ExpenseDetail() {
  const { expenseId = '' } = useParams();
  // One screen state per expense: an open delete step must not carry over to another expense.
  return <DetailScreen key={expenseId} expenseId={expenseId} />;
}

function DetailScreen({ expenseId }: { expenseId: string }) {
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const { state, memberId, groupId } = ctx;
  const record = state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;

  const d = t.expenses.detail;
  const { data } = record;
  const today = dateInZone(ctx.timeZone);
  const base = state.group?.data.base_currency ?? data.currency;
  const foreign = data.currency !== base;
  // Original amount, then the group currency amount in brackets where it differs.
  const both = (n: number, baseN: number) => formatWithBase(n, data.currency, baseN, base);
  const refunds = refundStatus(state, record.id);
  const refunded = refunds !== null && refunds.kind !== 'none' ? refunds : null;
  const original = refundOriginal(state, record);
  const open = isOpenReceipt(data.split);
  const payerNames = payerNamesOf(state, data.payers);
  const money = (lines: readonly MoneyLine[]) =>
    lines.map((line) => {
      const name = memberName(state, line.member_id);
      const who = line.member_id === memberId ? d.you(name) : name;
      return { id: line.member_id, name, who, amount: both(line.amount, line.base_amount) };
    });

  return (
    <section aria-labelledby="screen-title" className="expense-detail">
      <PageHeader
        title={t.common.expense}
        plainTitle
        backTo="/expenses"
        backState={RESTORE_LIST}
        backLabel={t.common.back}
        action={
          original === undefined ? (
            <Link
              className="icon-button icon-button--framed expense-detail-edit"
              to={`/expenses/${record.id}/edit`}
              aria-label={t.common.editExpense}
            >
              <PencilIcon className="icon" />
            </Link>
          ) : null
        }
      />
      <Hero record={record} refunded={refunded} both={both} foreign={foreign} />
      <EstimateNotice state={state} record={record} />
      <InactiveNotice state={state} record={record} today={today} />

      <Fields
        state={state}
        record={record}
        original={original}
        base={base}
        payerNames={payerNames}
        today={today}
      />

      {data.payers.length > 1 ? <Rows title={d.payers} rows={money(data.payers)} /> : null}
      {data.split.method === 'item' && open ? null : (
        <Rows title={t.common.shares} rows={money(data.shares)} />
      )}
      {refunds === null || refunds.refunds.length === 0 ? null : (
        <section className="card-section">
          <SectionLabel>{t.refunds.listTitle}</SectionLabel>
          <ul className="card__rows card detail-shares">
            {refunds.refunds.map((refund) => (
              <li key={refund.id} className="card__row">
                <Link to={`/expenses/${refund.id}`}>
                  {t.refunds.row(
                    formatShortDate(refund.data.expense_date, today),
                    formatAmount(-refund.data.amount, refund.data.currency),
                    refund.data.note,
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.split.method === 'item' ? (
        <ReceiptSummary state={state} record={record} groupId={groupId} />
      ) : null}
      <PhotoSection
        groupId={groupId}
        memberId={memberId}
        state={state}
        ownerType="expense"
        ownerId={record.id}
      />

      {/* Refund and Delete in the foot; Delete opens the sheet of Edit expense (EditExpenseDelete). */}
      <div className="form-actions detail-actions" role="group" aria-label={d.actions}>
        {original === undefined ? null : (
          <p className="form-actions__summary">{t.refunds.noEdit}</p>
        )}
        <div className="detail-actions__row">
          {refunds !== null && refunds.remaining > 0 && !open ? (
            <Link className="button button--secondary" to={`/expenses/${record.id}/refund`}>
              <UndoIcon className="icon" />
              {t.common.refund}
            </Link>
          ) : null}
          <DeleteAction
            groupId={groupId}
            memberId={memberId}
            state={state}
            record={record}
            today={today}
            look="button"
          />
        </div>
      </div>
    </section>
  );
}

type Refunded = Exclude<NonNullable<ReturnType<typeof refundStatus>>, { kind: 'none' }>;

/** The title as the hero's label (the screen's heading), the amount and its marks. */
function Hero(props: {
  record: ExpenseRecord;
  refunded: Refunded | null;
  both: (n: number, baseN: number) => string;
  foreign: boolean;
}) {
  const { record, refunded, both, foreign } = props;
  const { data } = record;
  return (
    <>
      <AmountHero label={data.title} labelKind={{ title: 'screen-title' }}>
        <Money
          text={
            data.estimate === true
              ? t.expenses.list.rowApprox(both(data.amount, data.base_amount))
              : both(data.amount, data.base_amount)
          }
        />
        {foreign && data.rate_source === 'provisional' ? <ProvisionalMark /> : null}
        {data.amount < 0 ? <span className="badge">{t.common.refund}</span> : null}
        {refunded ? (
          <span className="badge">
            {refunded.kind === 'full' ? t.common.refunded : t.refunds.tagPartial}
          </span>
        ) : null}
        {record.lastSeq === null ? (
          <span className="badge">{t.expenses.common.pendingBadge}</span>
        ) : null}
      </AmountHero>
      {refunded ? (
        <p className="detail-refund-state">
          {refunded.kind === 'full'
            ? t.common.refunded
            : t.refunds.partly(
                formatAmount(refunded.refunded, data.currency),
                formatAmount(refunded.amount, data.currency),
              )}
        </p>
      ) : null}
    </>
  );
}

/** The fields: refund of, paid by, date, rate, category, bill and split. */
function Fields(props: {
  state: ProjectionState;
  record: ExpenseRecord;
  original: ReturnType<typeof refundOriginal>;
  base: string;
  payerNames: readonly string[];
  today: string;
}) {
  const { state, record, original, base, payerNames, today } = props;
  const { data } = record;
  const foreign = data.currency !== base;
  const direction = useRateDirection();
  return (
    <dl className="detail-list">
      {original === undefined ? null : (
        <Field label={t.common.refundOf}>
          {original.deleted ? (
            t.refunds.originalDeleted(original.data.title)
          ) : (
            <Link to={`/expenses/${original.id}`}>{t.refunds.refundOf(original.data.title)}</Link>
          )}
        </Field>
      )}
      <Field label={t.common.paidBy}>
        {data.payers.length > 1 ? t.expenses.list.severalPaid(payerNames) : payerNames[0]}
      </Field>
      <Field label={t.common.date}>{formatShortDate(data.expense_date, today)}</Field>
      {foreign ? (
        <>
          <Field label={t.common.exchangeRate}>
            <RatePair
              text={ratePair(
                { status: 'ready', rate: data.rate, source: data.rate_source, rateDate: null },
                data.currency,
                base,
                direction,
              )}
            />
          </Field>
          <Field label={t.common.rateSource}>{sourceText(data.rate_source)}</Field>
          <Field label={t.currency.rate.detailDate}>
            {data.rate_date === undefined
              ? t.currency.rate.dateNone
              : formatShortDate(data.rate_date, today)}
          </Field>
        </>
      ) : null}
      <Field label={t.common.category}>{categoryDisplay(state, data.category_id).label}</Field>
      <BillField bill={billOfExpense(state, record)} />
      <Field label={t.common.split}>
        {t.expenses.detail.splitLine(t.expenses.methods[data.split.method], data.shares.length)}
      </Field>
    </dl>
  );
}

type MoneyLine = { member_id: string; amount: number; base_amount: number };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Repeats (16 Dec): the bill the expense is a run of, how often, and whether it varies. */
function BillField({ bill }: { bill: ReturnType<typeof billOfExpense> }) {
  if (bill === null) return null;
  const r = t.recurring;
  return (
    <Field label={r.repeatsLabel}>
      {bill.title === null ? (
        r.markDeleted
      ) : (
        <Link to={`/more/recurring/${bill.id}`} aria-label={r.detailLink(bill.title)}>
          {r.repeatsLine(bill.title, r.everyWord[bill.frequency], bill.varies)}
        </Link>
      )}
    </Field>
  );
}

/** A run that counts an estimate: what it is, and the way to put in the real bill. */
function EstimateNotice(props: { state: ProjectionState; record: ExpenseRecord }) {
  const { record } = props;
  if (record.data.estimate !== true) return null;
  const bill = billOfExpense(props.state, record);
  const title = (bill?.title ?? record.data.title).toLowerCase();
  return (
    <div className="notice notice--info" role="status">
      <div className="notice__body">
        <p>{t.recurring.estimateNote(title, estimateBasis(props.state, record))}</p>
        <div className="notice__actions">
          <Link className="button" to={`/expenses/${record.id}/edit`}>
            {t.recurring.putRealBill}
          </Link>
        </div>
      </div>
    </div>
  );
}

/** A titled card of members with an amount each: the payers or the shares. */
function Rows(props: {
  title: string;
  rows: readonly { id: string; name: string; who: string; amount: string }[];
}) {
  return (
    <section className="card-section">
      <SectionLabel>{props.title}</SectionLabel>
      <ul className="card__rows card detail-shares">
        {props.rows.map((row) => (
          <li key={row.id} className="card__row">
            <span className="card__who">
              <Avatar letter={initialOf(row.name)} />
              {row.who}
            </span>
            <span className="detail-shares__amount">{row.amount}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A member of the expense is not active on its date (D15): a leave date and this expense came
 * from two devices. It is allowed (F06), so this is a soft note.
 */
function InactiveNotice(props: { state: ProjectionState; record: ExpenseRecord; today: string }) {
  const { payers, shares, expense_date: date } = props.record.data;
  const ids = [...payers, ...shares].map((l) => l.member_id);
  const names = inactiveOnDate(props.state, date, ids).map((id) => memberName(props.state, id));
  if (names.length === 0) return null;
  return (
    <Notice role="status">
      {t.expenses.inactiveOnExpense(
        joinNames(names),
        names.length,
        formatShortDate(date, props.today),
      )}
    </Notice>
  );
}
