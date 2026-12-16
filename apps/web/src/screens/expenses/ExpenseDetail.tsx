import { Link, useParams } from 'react-router-dom';
import { isOpenReceipt, refundOriginal, refundStatus } from '@balance/core';
import { PageHeader } from '../../components/PageHeader';
import { PencilIcon } from '../../components/icons';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { formatWithBase } from '../../features/currency/format';
import { inactiveOnDate, memberName } from '../../features/expenses/members';
import { joinNames } from '../../features/roster';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { Notice } from './fields';
import { NotFound } from './NotFound';
import { RESTORE_LIST } from './list-model';
import { PhotoSection } from '../attachments/PhotoSection';
import { ReceiptSummary } from '../receipt-assign/ReceiptSummary';
import {
  AmountLine,
  DetailActions,
  DetailFields,
  MoneyRows,
  RefundList,
} from './ExpenseDetailParts';

/**
 * Expense detail (board ExpenseDetail): header "Expense" with the edit pencil, the title and the
 * big amount, a card of fields, the shares, the linked refunds (D39), and Refund and Delete at
 * the foot. A delete takes the live refunds with it, in the same step.
 */
export function ExpenseDetail() {
  const { expenseId = '' } = useParams();
  // One screen state per expense: an open delete step must not carry over to another expense.
  return <ExpenseDetailScreen key={expenseId} expenseId={expenseId} />;
}

function ExpenseDetailScreen({ expenseId }: { expenseId: string }) {
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;

  const d = t.expenses.detail;
  const { data } = record;
  const { state } = ctx;
  const today = dateInZone(ctx.timeZone);
  const baseCurrency = state.group?.data.base_currency ?? data.currency;
  // Original amount, then the group currency amount in brackets where it differs.
  const both = (n: number, baseN: number) => formatWithBase(n, data.currency, baseN, baseCurrency);
  const itemInputs = data.split.method === 'item' ? data.split.inputs : null;
  // Linked refunds (D39): the state of an original, or the original of a refund.
  const refunds = refundStatus(state, record.id);
  const original = refundOriginal(state, record);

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
      <h1 id="screen-title" className="detail-title">
        {data.title}
      </h1>

      <AmountLine record={record} refunds={refunds} baseCurrency={baseCurrency} both={both} />
      <InactiveNotice state={state} date={data.expense_date} today={today} lines={data} />

      <DetailFields
        state={state}
        record={record}
        original={original}
        baseCurrency={baseCurrency}
        today={today}
      />

      {data.payers.length > 1 ? (
        <MoneyRows
          title={d.payers}
          lines={data.payers}
          state={state}
          both={both}
          memberId={ctx.memberId}
        />
      ) : null}

      {itemInputs !== null && isOpenReceipt(data.split) ? null : (
        <MoneyRows
          title={t.common.shares}
          lines={data.shares}
          state={state}
          both={both}
          memberId={ctx.memberId}
        />
      )}

      <RefundList refunds={refunds} today={today} />

      {itemInputs !== null ? (
        <ReceiptSummary state={state} record={record} groupId={ctx.groupId} />
      ) : null}

      <PhotoSection
        groupId={ctx.groupId}
        memberId={ctx.memberId}
        state={state}
        ownerType="expense"
        ownerId={record.id}
      />

      <DetailActions
        groupId={ctx.groupId}
        memberId={ctx.memberId}
        record={record}
        refunds={refunds}
        original={original}
        state={state}
        today={today}
      />
    </section>
  );
}

/**
 * Soft warning: a member of the expense is not active on its date (D15). This happens when
 * a member's leave date and this expense came from two devices. It is allowed (F06).
 */
function InactiveNotice(props: {
  state: Parameters<typeof inactiveOnDate>[0];
  date: string;
  today: string;
  lines: { payers: readonly { member_id: string }[]; shares: readonly { member_id: string }[] };
}) {
  const ids = [...props.lines.payers, ...props.lines.shares].map((l) => l.member_id);
  const names = inactiveOnDate(props.state, props.date, ids).map((id) =>
    memberName(props.state, id),
  );
  if (names.length === 0) return null;
  return (
    <Notice role="status">
      {t.expenses.inactiveOnExpense(
        joinNames(names),
        names.length,
        formatShortDate(props.date, props.today),
      )}
    </Notice>
  );
}
