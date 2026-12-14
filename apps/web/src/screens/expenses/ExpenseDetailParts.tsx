import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isOpenReceipt, refundOriginal, refundStatus } from '@balance/core';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { ratePair, sourceText } from '../../features/currency/rate-text';
import { deleteExpense } from '../../features/expenses/actions';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, memberName } from '../../features/expenses/members';
import type { useExpenseScreenContext } from '../../features/expenses/state';
import { categoryDisplay, payerNamesOf } from '../../features/expenses/view';
import { navigateUp } from '../../features/navigation/up';
import { billOfExpense } from '../../features/recurring';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { Avatar, Notice } from './fields';
import { CategoryGlyph } from '../../components/CategoryTile';
import { categoryVisual } from '../../features/categories/visual';

type State = NonNullable<ReturnType<typeof useExpenseScreenContext>>['state'];
type ExpenseRecord = NonNullable<State['expenses'][string]>;
type Refunds = ReturnType<typeof refundStatus>;
type Original = ReturnType<typeof refundOriginal>;
/** Formats an amount, with the group currency amount in brackets where it differs. */
type Both = (n: number, baseN: number) => string;

interface AmountLineProps {
  record: ExpenseRecord;
  refunds: Refunds;
  baseCurrency: string;
  both: Both;
}

/** The amount with its marks (provisional, refund, refunded, pending), and the refund state. */
export function AmountLine({ record, refunds, baseCurrency, both }: AmountLineProps) {
  const r = t.refunds;
  const { data } = record;
  const refunded = refunds !== null && refunds.kind !== 'none' ? refunds : null;
  return (
    <>
      <p className="detail-amount">
        {both(data.amount, data.base_amount)}
        {data.currency !== baseCurrency && data.rate_source === 'provisional' ? (
          <ProvisionalMark />
        ) : null}
        {data.amount < 0 ? <span className="badge">{t.expenses.common.refundBadge}</span> : null}
        {refunded ? (
          <span className="badge">{refunded.kind === 'full' ? r.tagFull : r.tagPartial}</span>
        ) : null}
        {record.lastSeq === null ? (
          <span className="badge">{t.expenses.common.pendingBadge}</span>
        ) : null}
      </p>
      {refunded ? (
        <p className="detail-refund-state">
          {refunded.kind === 'full'
            ? r.full
            : r.partly(
                formatAmount(refunded.refunded, data.currency),
                formatAmount(refunded.amount, data.currency),
              )}
        </p>
      ) : null}
    </>
  );
}

interface DetailFieldsProps {
  state: State;
  record: ExpenseRecord;
  original: Original;
  baseCurrency: string;
  today: string;
}

/** The fields of the expense: refund of, paid by, date, rate, category, bill and method. */
export function DetailFields({ state, record, original, baseCurrency, today }: DetailFieldsProps) {
  const d = t.expenses.detail;
  const { data } = record;
  const category = categoryDisplay(state, data.category_id);
  const payerNames = payerNamesOf(state, data.payers);
  return (
    <dl className="detail-list">
      {original !== undefined ? <OriginalRow original={original} /> : null}
      <div>
        <dt>{d.paidBy}</dt>
        <dd>{data.payers.length > 1 ? t.expenses.list.severalPaid(payerNames) : payerNames[0]}</dd>
      </div>
      <div>
        <dt>{d.date}</dt>
        <dd>{formatShortDate(data.expense_date, today)}</dd>
      </div>
      {data.currency !== baseCurrency ? (
        <RateRows record={record} baseCurrency={baseCurrency} today={today} />
      ) : null}
      <div>
        <dt>{d.category}</dt>
        <dd>
          <span aria-hidden="true">
            <CategoryGlyph visual={categoryVisual(state, data.category_id)} />
          </span>{' '}
          {category.label}
        </dd>
      </div>
      <BillRow bill={billOfExpense(state, record)} />
      <div>
        <dt>{d.method}</dt>
        <dd>{t.expenses.methods[data.split.method]}</dd>
      </div>
    </dl>
  );
}

function OriginalRow({ original }: { original: NonNullable<Original> }) {
  const r = t.refunds;
  return (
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
  );
}

function RateRows({
  record,
  baseCurrency,
  today,
}: {
  record: ExpenseRecord;
  baseCurrency: string;
  today: string;
}) {
  const c = t.currency.rate;
  const { data } = record;
  return (
    <>
      <div>
        <dt>{c.detailRate}</dt>
        <dd>
          {ratePair(
            { status: 'ready', rate: data.rate, source: data.rate_source, rateDate: null },
            data.currency,
            baseCurrency,
          )}
        </dd>
      </div>
      <div>
        <dt>{c.detailSource}</dt>
        <dd>{sourceText(data.rate_source)}</dd>
      </div>
      <div>
        <dt>{c.detailDate}</dt>
        <dd>
          {data.rate_date === undefined ? c.dateNone : formatShortDate(data.rate_date, today)}
        </dd>
      </div>
    </>
  );
}

function BillRow({ bill }: { bill: ReturnType<typeof billOfExpense> }) {
  if (bill === null) return null;
  return (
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
  );
}

interface MoneyRowsProps {
  title: string;
  lines: readonly { member_id: string; amount: number; base_amount: number }[];
  state: State;
  both: Both;
}

/** A titled list of members with an amount each: the payers or the shares. */
export function MoneyRows({ title, lines, state, both }: MoneyRowsProps) {
  return (
    <>
      <h2>{title}</h2>
      <ul className="card__rows card detail-shares">
        {lines.map((line) => (
          <li key={line.member_id} className="card__row">
            <span className="card__who">
              <Avatar letter={initialOf(memberName(state, line.member_id))} />
              {memberName(state, line.member_id)}
            </span>
            <span>{both(line.amount, line.base_amount)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The refunds of this expense, each a link to its own detail. */
export function RefundList({ refunds, today }: { refunds: Refunds; today: string }) {
  const r = t.refunds;
  if (refunds === null || refunds.refunds.length === 0) return null;
  return (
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
  );
}

interface DetailActionsProps {
  groupId: string;
  memberId: string;
  record: ExpenseRecord;
  refunds: Refunds;
  original: Original;
}

/** Actions on the whole expense: their own area at the end, apart from the photos. */
export function DetailActions({
  groupId,
  memberId,
  record,
  refunds,
  original,
}: DetailActionsProps) {
  const d = t.expenses.detail;
  const r = t.refunds;
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const canRefund = refunds !== null && refunds.remaining > 0 && !isOpenReceipt(record.data.split);
  const refundCount = refunds?.refunds.length ?? 0;

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await deleteExpense({ groupId, memberId }, record.id, record.version);
      navigateUp(navigate, '/expenses');
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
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
            {refundCount > 0 ? ` ${r.confirmAlso(refundCount)}` : ''}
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
  );
}
