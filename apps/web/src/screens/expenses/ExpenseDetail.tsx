import { Link, useParams } from '../../app/router';
import {
  countsFrom,
  isOpenReceipt,
  isUpcoming,
  refundOriginal,
  refundStatus,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { SectionLabel } from '../../components/Card';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';
import { PencilIcon, UndoIcon } from '../../components/icons';
import { formatAmount, formatWithBase } from '../../components/money';
import { inactiveOnDate, memberName } from '../../features/expenses/data';
import { payerNamesOf } from '../../features/expenses/list';
import { billOfExpense, estimateBasis } from '../../features/recurring';
import { formatShortDate, joinNames } from '../../group/format';
import { t } from '../../i18n';
import { PhotoSection } from '../attachments/PhotoSection';
import { ReceiptSummary } from '../receipt-assign/ReceiptSummary';
import { Comments } from './Comments';
import { DeleteAction } from './DeleteAction';
import { RESTORE_LIST } from './ExpensesList';
import { EXPENSE_GONE, live, useRecord } from '../RecordPage';
import { Fields, Hero, Rows, type MoneyLine } from './detail-parts';
import '../../styles/card.css';

/**
 * Expense detail (board ExpenseDetail): the edit pencil, the title and the big amount, a card of
 * fields, the payers and shares, the linked refunds (D39), the receipt, the photos, the comments, and Refund and
 * Delete at the foot. A delete takes the live refunds with it, in the same step.
 */
export function ExpenseDetail() {
  const { expenseId = '' } = useParams();
  // One screen state per expense: an open delete step must not carry over to another expense.
  return <DetailScreen key={expenseId} expenseId={expenseId} />;
}

/** The refunds of this expense, each a link to its own expense. */
function Refunds(props: { status: ReturnType<typeof refundStatus>; today: string }) {
  const { status, today } = props;
  if (status === null || status.refunds.length === 0) return null;
  return (
    <section className="card-section">
      <SectionLabel>{t.refunds.listTitle}</SectionLabel>
      <ul className="plain-list card__rows detail-shares">
        {status.refunds.map((refund) => (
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
  );
}

function DetailScreen({ expenseId }: { expenseId: string }) {
  const found = useRecord((g) => live(g.state.expenses[expenseId]), EXPENSE_GONE);
  if (found.page !== undefined) return found.page;
  const { g: ctx, record } = found;
  const { state, memberId, groupId } = ctx;

  const d = t.expenses.detail;
  const { data } = record;
  const today = ctx.today;
  const base = ctx.currency;
  const foreign = data.currency !== base;
  // Original amount, then the group currency amount in brackets where it differs.
  const both = (n: number, baseN: number) => formatWithBase(n, data.currency, baseN, base);
  const refunds = refundStatus(state, record.id);
  const refunded = refunds !== null && refunds.kind !== 'none' ? refunds : null;
  const original = refundOriginal(state, record);
  const open = isOpenReceipt(data.split);
  const upcoming = isUpcoming(state, record, today);
  const payerNames = payerNamesOf(state, data.payers);
  const tones = ctx.tones;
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
      <Hero
        record={record}
        refunded={refunded}
        both={both}
        foreign={foreign}
        me={open ? undefined : memberId}
      />
      {upcoming ? (
        <Notice role="status">
          {d.upcoming(formatShortDate(countsFrom(state, record), today))}
        </Notice>
      ) : null}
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

      {data.payers.length > 1 ? (
        <Rows title={d.payers} rows={money(data.payers)} tones={tones} />
      ) : null}
      {data.split.method === 'item' && open ? null : (
        <Rows title={t.common.shares} rows={money(data.shares)} tones={tones} />
      )}
      <Refunds status={refunds} today={today} />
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
      <Comments g={ctx} expenseId={record.id} />

      {/* Refund and Delete in the foot; Delete opens the sheet of Edit expense (EditExpenseDelete). */}
      <div className="form-actions form-actions--end" role="group" aria-label={d.actions}>
        {original === undefined ? null : (
          <p className="text-meta form-actions__summary">{t.refunds.noEdit}</p>
        )}
        <div className="button-row button-row--fill">
          {refunds !== null && refunds.remaining > 0 && !open && !upcoming ? (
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
          <Link className="button" to={`/expenses/${record.id}/bill`}>
            {t.recurring.putRealBill}
          </Link>
        </div>
      </div>
    </div>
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
