import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { deleteExpense } from '../../features/expenses/actions';
import { formatWithBase } from '../../features/currency/format';
import { ratePair, sourceText } from '../../features/currency/rate-text';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { inactiveOnDate, initialOf, memberName } from '../../features/expenses/members';
import { joinNames } from '../../features/roster';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { categoryDisplay, payerNamesOf } from '../../features/expenses/view';
import { billOfExpense } from '../../features/recurring';
import { isOpenReceipt, refundOriginal, refundStatus } from '@balance/core';
import { formatAmount } from '../../features/expenses/format';
import { Avatar, Notice } from './fields';
import { NotFound } from './NotFound';
import { RESTORE_LIST } from './list-model';
import { PhotoSection } from '../attachments/PhotoSection';
import { ReceiptSummary } from '../receipt-assign/ReceiptSummary';
import { navigateUp } from '../../features/navigation/up';

/**
 * Expense detail: every field, the shares, the linked refunds (D39), and the actions Edit, Refund,
 * and Delete with a confirmation. A delete takes the live refunds with it, in the same step.
 */
export function ExpenseDetail() {
  const { expenseId = '' } = useParams();
  // One screen state per expense: an open delete step must not carry over to another expense.
  return <ExpenseDetailScreen key={expenseId} expenseId={expenseId} />;
}

function ExpenseDetailScreen({ expenseId }: { expenseId: string }) {
  const navigate = useNavigate();
  const ctx = useExpenseScreenContext();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;

  const d = t.expenses.detail;
  const { data } = record;
  const { state } = ctx;
  const today = dateInZone(ctx.timeZone);
  const category = categoryDisplay(state, data.category_id);
  const baseCurrency = state.group?.data.base_currency ?? data.currency;
  const foreign = data.currency !== baseCurrency;
  // Original amount, then the group currency amount in brackets where it differs.
  const both = (n: number, baseN: number) => formatWithBase(n, data.currency, baseN, baseCurrency);
  const payerNames = payerNamesOf(state, data.payers);
  const severalPayers = data.payers.length > 1;
  const bill = billOfExpense(state, record);
  const itemInputs = data.split.method === 'item' ? data.split.inputs : null;
  // Linked refunds (D39): the state of an original, or the original of a refund.
  const refunds = refundStatus(state, record.id);
  const original = refundOriginal(state, record);
  const r = t.refunds;
  const canRefund = refunds !== null && refunds.remaining > 0 && !isOpenReceipt(data.split);

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await deleteExpense(
        { groupId: ctx?.groupId ?? '', memberId: ctx?.memberId ?? '' },
        expenseId,
        record?.version ?? 0,
      );
      navigateUp(navigate, '/expenses');
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title">
      <PageHeader
        title={data.title}
        backTo="/expenses"
        backState={RESTORE_LIST}
        backLabel={t.expenses.common.back}
      />

      <p className="detail-amount">
        {both(data.amount, data.base_amount)}
        {foreign && data.rate_source === 'provisional' ? <ProvisionalMark /> : null}
        {data.amount < 0 ? <span className="badge">{t.expenses.common.refundBadge}</span> : null}
        {refunds !== null && refunds.kind !== 'none' ? (
          <span className="badge">{refunds.kind === 'full' ? r.tagFull : r.tagPartial}</span>
        ) : null}
        {record.lastSeq === null ? (
          <span className="badge">{t.expenses.common.pendingBadge}</span>
        ) : null}
      </p>
      {refunds !== null && refunds.kind !== 'none' ? (
        <p className="detail-refund-state">
          {refunds.kind === 'full'
            ? r.full
            : r.partly(
                formatAmount(refunds.refunded, data.currency),
                formatAmount(refunds.amount, data.currency),
              )}
        </p>
      ) : null}
      <InactiveNotice state={state} date={data.expense_date} today={today} lines={data} />

      <dl className="detail-list">
        {original !== undefined ? (
          <div>
            <dt>{r.refundOfLabel}</dt>
            <dd>
              {original.deleted ? (
                r.originalDeleted(original.data.title)
              ) : (
                <Link to={`/expenses/${original.id}`}>{r.refundOf(original.data.title)}</Link>
              )}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{d.paidBy}</dt>
          <dd>{severalPayers ? t.expenses.list.severalPaid(payerNames) : payerNames[0]}</dd>
        </div>
        <div>
          <dt>{d.date}</dt>
          <dd>{formatShortDate(data.expense_date, today)}</dd>
        </div>
        {foreign ? (
          <>
            <div>
              <dt>{t.currency.rate.detailRate}</dt>
              <dd>
                {ratePair(
                  { status: 'ready', rate: data.rate, source: data.rate_source, rateDate: null },
                  data.currency,
                  baseCurrency,
                )}
              </dd>
            </div>
            <div>
              <dt>{t.currency.rate.detailSource}</dt>
              <dd>{sourceText(data.rate_source)}</dd>
            </div>
            <div>
              <dt>{t.currency.rate.detailDate}</dt>
              <dd>
                {data.rate_date === undefined
                  ? t.currency.rate.dateNone
                  : formatShortDate(data.rate_date, today)}
              </dd>
            </div>
          </>
        ) : null}
        <div>
          <dt>{d.category}</dt>
          <dd>
            <span aria-hidden="true">{category.icon}</span> {category.label}
          </dd>
        </div>
        {bill !== null ? (
          <div>
            <dt>{t.recurring.detailLabel}</dt>
            <dd>
              <span className="badge">{t.recurring.mark}</span>{' '}
              {bill.title !== null ? (
                <Link to={`/more/recurring/${bill.id}`}>{t.recurring.detailLink(bill.title)}</Link>
              ) : (
                t.recurring.markDeleted
              )}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{d.method}</dt>
          <dd>{t.expenses.methods[data.split.method]}</dd>
        </div>
      </dl>

      {severalPayers ? (
        <>
          <h2>{d.payers}</h2>
          <ul className="card__rows card detail-shares">
            {data.payers.map((p) => (
              <li key={p.member_id} className="card__row">
                <span className="card__who">
                  <Avatar letter={initialOf(memberName(state, p.member_id))} />
                  {memberName(state, p.member_id)}
                </span>
                <span>{both(p.amount, p.base_amount)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {itemInputs !== null && isOpenReceipt(data.split) ? null : (
        <>
          <h2>{d.shares}</h2>
          <ul className="card__rows card detail-shares">
            {data.shares.map((s) => (
              <li key={s.member_id} className="card__row">
                <span className="card__who">
                  <Avatar letter={initialOf(memberName(state, s.member_id))} />
                  {memberName(state, s.member_id)}
                </span>
                <span>{both(s.amount, s.base_amount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {refunds !== null && refunds.refunds.length > 0 ? (
        <>
          <h2>{r.listTitle}</h2>
          <ul className="card__rows card detail-shares">
            {refunds.refunds.map((refund) => (
              <li key={refund.id} className="card__row">
                <Link to={`/expenses/${refund.id}`}>
                  {r.row(
                    formatShortDate(refund.data.expense_date, today),
                    formatAmount(-refund.data.amount, refund.data.currency),
                    refund.data.note,
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}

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

      {/* Actions on the whole expense: their own area at the end, apart from the photos. */}
      <div className="detail-actions" role="group" aria-label={d.actions}>
        {confirming ? (
          <div
            role="alertdialog"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-body"
            className="confirm"
          >
            <h2 id="confirm-title">{d.confirmTitle}</h2>
            <p id="confirm-body">
              {d.confirmBody}
              {refunds !== null && refunds.refunds.length > 0
                ? ` ${r.confirmAlso(refunds.refunds.length)}`
                : ''}
            </p>
            {failed ? (
              <Notice tone="error" role="alert">
                {d.deleteFailed}
              </Notice>
            ) : null}
            <div className="button-row">
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void remove()}
              >
                {d.confirmYes}
              </button>
              <button
                type="button"
                className="button button--secondary"
                ref={keepRef}
                autoFocus
                onClick={() => setConfirming(false)}
              >
                {d.confirmNo}
              </button>
            </div>
          </div>
        ) : (
          <div className="button-row">
            {original === undefined ? (
              <Link className="button" to={`/expenses/${record.id}/edit`}>
                {d.edit}
              </Link>
            ) : (
              <p className="field__hint">{r.noEdit}</p>
            )}
            {canRefund ? (
              <Link className="button button--secondary" to={`/expenses/${record.id}/refund`}>
                {r.action}
              </Link>
            ) : null}
            <button
              type="button"
              className="button button--danger"
              onClick={() => setConfirming(true)}
            >
              {d.delete}
            </button>
          </div>
        )}
      </div>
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
      {t.members.inactiveOnExpense(
        joinNames(names),
        names.length,
        formatShortDate(props.date, props.today),
      )}
    </Notice>
  );
}
