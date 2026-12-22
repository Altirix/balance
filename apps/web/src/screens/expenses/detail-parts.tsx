import { Link } from '../../app/router';
import {
  refundOriginal,
  refundStatus,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { AmountHero, Money } from '../../components/AmountHero';
import { SectionLabel } from '../../components/Card';
import { ProvisionalMark } from '../../components/ProvisionalMark';
import { useRateDirection } from '../../components/rate-direction';
import { ratePair, sourceText } from '../../components/rate-text';
import { formatAmount } from '../../components/money';

import { DetailField as Field } from '../../components/DetailField';
import { categoryDisplay, categoryLead, payersLead } from '../../features/expenses/list';
import { billOfExpense } from '../../features/recurring';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { MemberAvatar } from '../../components/MemberAvatar';
import { RatePair } from '../../components/form/RatePair';
import '../../styles/badge.css';
import '../../styles/card.css';

/*
 * The parts of an expense shown read-only: the hero, the card of fields and the cards of members
 * with an amount. Expense detail and the deleted expense of Activity (board DeletedItem) share them.
 */

export type Refunded = Exclude<NonNullable<ReturnType<typeof refundStatus>>, { kind: 'none' }>;

/** The title as the hero's label (the screen's heading), the amount and its marks. */
export function Hero(props: {
  record: ExpenseRecord;
  refunded: Refunded | null;
  /** A deleted expense (board DeletedItem): the title struck through, the amount muted. */
  deleted?: boolean;
  /** This device's member: their share shows under the amount. */
  me?: string | null;
  both: (n: number, baseN: number) => string;
  foreign: boolean;
}) {
  const { record, refunded, both, foreign, deleted = false, me } = props;
  const { data } = record;
  const share = data.shares.find((line) => line.member_id === me);
  return (
    <>
      <AmountHero
        label={data.title}
        labelKind={{ title: deleted ? 'deleted-title' : 'screen-title' }}
        tone={deleted ? 'deleted' : undefined}
        sub={
          share === undefined ? undefined : (
            <>
              {t.expenses.detail.yourShare} <strong>{both(share.amount, share.base_amount)}</strong>
            </>
          )
        }
      >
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
export function Fields(props: {
  state: ProjectionState;
  record: ExpenseRecord;
  original: ReturnType<typeof refundOriginal>;
  base: string;
  payerNames: readonly string[];
  today: string;
  /** Leave out the Split row (board DeletedItem shows the shares card only). */
  noSplit?: boolean;
}) {
  const { state, record, original, base, payerNames, today, noSplit = false } = props;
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
      <Field label={t.common.paidBy} lead={payersLead(state, data.payers)}>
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
      <Field label={t.common.category} lead={categoryLead(state, data.category_id)}>
        {categoryDisplay(state, data.category_id).label}
      </Field>
      <BillField bill={billOfExpense(state, record)} />
      {noSplit ? null : (
        <Field label={t.common.split}>
          {t.expenses.detail.splitLine(t.expenses.methods[data.split.method], data.shares.length)}
        </Field>
      )}
    </dl>
  );
}

export type MoneyLine = { member_id: string; amount: number; base_amount: number };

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

/** A titled card of members with an amount each: the payers or the shares. */
export function Rows(props: {
  title: string;
  rows: readonly { id: string; name: string; who: string; amount: string }[];
  /** Avatar tones by member, in join order. */
  tones: ReadonlyMap<string, number>;
}) {
  return (
    <section className="card-section">
      <SectionLabel>{props.title}</SectionLabel>
      <ul className="plain-list card__rows detail-shares">
        {props.rows.map((row) => (
          <li key={row.id} className="card__row">
            <span className="card__who">
              <MemberAvatar name={row.name} index={props.tones.get(row.id) ?? 0} size="row" />
              {row.who}
            </span>
            <span className="detail-shares__amount">{row.amount}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
