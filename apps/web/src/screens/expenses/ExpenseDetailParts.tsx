import { AmountHero, Money } from '../../components/AmountHero';
import { SectionLabel } from '../../components/Card';
import { Link } from '../../app/router';
import { isOpenReceipt, refundOriginal, refundStatus, type ProjectionState } from '@balance/core';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { useRateDirection } from '../../features/currency/rate-direction';
import { ratePair, sourceText } from '../../features/currency/rate-text';
import { RatePair } from './RatePair';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, memberName } from '../../features/expenses/members';
import type { useExpenseScreenContext } from '../../features/expenses/state';
import { categoryDisplay, payerNamesOf } from '../../features/expenses/view';
import { billOfExpense } from '../../features/recurring';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { DeleteAction } from './DeleteAction';
import { UndoIcon } from '../../components/icons';
import { Avatar } from './fields';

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

/** The title as the hero's label (the screen's heading), the amount with its marks (provisional,
 * refund, refunded, pending), and the refund state. */
export function AmountLine({ record, refunds, baseCurrency, both }: AmountLineProps) {
  const r = t.refunds;
  const { data } = record;
  const refunded = refunds !== null && refunds.kind !== 'none' ? refunds : null;
  return (
    <>
      <AmountHero label={data.title} labelKind={{ title: 'screen-title' }}>
        <Money text={both(data.amount, data.base_amount)} />
        {data.currency !== baseCurrency && data.rate_source === 'provisional' ? (
          <ProvisionalMark />
        ) : null}
        {data.amount < 0 ? <span className="badge">{t.common.refund}</span> : null}
        {refunded ? (
          <span className="badge">
            {refunded.kind === 'full' ? t.common.refunded : r.tagPartial}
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
        <dt>{t.common.paidBy}</dt>
        <dd>{data.payers.length > 1 ? t.expenses.list.severalPaid(payerNames) : payerNames[0]}</dd>
      </div>
      <div>
        <dt>{t.common.date}</dt>
        <dd>{formatShortDate(data.expense_date, today)}</dd>
      </div>
      {data.currency !== baseCurrency ? (
        <RateRows record={record} baseCurrency={baseCurrency} today={today} />
      ) : null}
      <div>
        <dt>{t.common.category}</dt>
        <dd>{category.label}</dd>
      </div>
      <BillRow bill={billOfExpense(state, record)} />
      <div>
        <dt>{t.common.split}</dt>
        <dd>{d.splitLine(t.expenses.methods[data.split.method], data.shares.length)}</dd>
      </div>
    </dl>
  );
}

function OriginalRow({ original }: { original: NonNullable<Original> }) {
  const r = t.refunds;
  return (
    <div>
      <dt>{t.common.refundOf}</dt>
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
  const direction = useRateDirection();
  return (
    <>
      <div>
        <dt>{t.common.exchangeRate}</dt>
        <dd>
          <RatePair
            text={ratePair(
              { status: 'ready', rate: data.rate, source: data.rate_source, rateDate: null },
              data.currency,
              baseCurrency,
              direction,
            )}
          />
        </dd>
      </div>
      <div>
        <dt>{t.common.rateSource}</dt>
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
  /** Me: my row reads "Marta (you)". */
  memberId: string;
}

/** A titled list of members with an amount each: the payers or the shares (board ExpenseDetail). */
export function MoneyRows({ title, lines, state, both, memberId }: MoneyRowsProps) {
  return (
    <section className="card-section">
      <SectionLabel>{title}</SectionLabel>
      <ul className="card__rows card detail-shares">
        {lines.map((line) => {
          const name = memberName(state, line.member_id);
          return (
            <li key={line.member_id} className="card__row">
              <span className="card__who">
                <Avatar letter={initialOf(name)} />
                {line.member_id === memberId ? t.expenses.detail.you(name) : name}
              </span>
              <span className="detail-shares__amount">{both(line.amount, line.base_amount)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The refunds of this expense, each a link to its own detail. */
export function RefundList({ refunds, today }: { refunds: Refunds; today: string }) {
  const r = t.refunds;
  if (refunds === null || refunds.refunds.length === 0) return null;
  return (
    <section className="card-section">
      <SectionLabel>{r.listTitle}</SectionLabel>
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
    </section>
  );
}

interface DetailActionsProps {
  groupId: string;
  memberId: string;
  record: ExpenseRecord;
  refunds: Refunds;
  original: Original;
  state: ProjectionState;
  today: string;
}

/**
 * Refund and Delete, side by side in the foot (board ExpenseDetail); Edit is the header pencil.
 * Delete opens the same sheet as the trash on Edit expense (board EditExpenseDelete, item 10).
 */
export function DetailActions({
  groupId,
  memberId,
  record,
  refunds,
  original,
  state,
  today,
}: DetailActionsProps) {
  const d = t.expenses.detail;
  const r = t.refunds;
  const canRefund = refunds !== null && refunds.remaining > 0 && !isOpenReceipt(record.data.split);

  return (
    <div className="form-actions detail-actions" role="group" aria-label={d.actions}>
      {original === undefined ? null : <p className="form-actions__summary">{r.noEdit}</p>}
      <div className="detail-actions__row">
        {canRefund ? (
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
  );
}
