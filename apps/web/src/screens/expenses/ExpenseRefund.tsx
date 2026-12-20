import { memberTones } from '../../features/roster';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { useState } from 'react';
import { Card, Row, Rows } from '../../components/Card';
import { useNavigate, useParams } from '../../app/router';
import {
  isOpenReceipt,
  refundStatus,
  type ExpenseRecord,
  type ProjectionState,
} from '@balance/core';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { memberName, refundExpense, selectableMembers } from '../../features/expenses/data';
import type { GroupView } from '../../features/settlements/group-view';
import { currencySymbol, formatAmount } from '../../components/money';
import {
  newRefundDraft,
  type PaidBy,
  payersCard,
  receiversFromPayers,
  type RefundDraft,
  refundView,
  type RefundView,
} from '../../features/expenses/form';
import { navigateUp } from '../../app/up';
import { MoneyField } from '../../components/form/fields';
import { refundErrors } from '../../components/form/messages';
import { notSaved, useSubmit } from '../../components/useSubmit';
import { EXPENSE_GONE, useRecord } from '../RecordPage';
import { PayersCard } from '../../components/form/PayersCard';
import { DateRow, TextRow } from '../../components/form/DetailsCard';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';

const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();

const FIELD_IDS = {
  amount: 'refund-amount',
  date: 'refund-date',
  note: 'refund-note',
  receiver: 'refund-receiver',
} as const;

/**
 * Route "/expenses/:expenseId/refund" (D39): money came back for a saved expense. One small step
 * with the amount (all that is left by default, lower for a partial refund), the date (today), an
 * optional note, and who got the money back (the payers in proportion; "Change who got it" opens
 * the same Paid by field as the expense form). Saving adds a new linked refund; the expense
 * itself never changes. Core plans every amount (`planRefund`).
 */
export function ExpenseRefund() {
  const { expenseId = '' } = useParams();
  const found = useRecord((g) => {
    const record = g.state.expenses[expenseId];
    const status = refundStatus(g.state, expenseId);
    return record === undefined || status === null ? null : { record, status };
  }, EXPENSE_GONE);
  if (found.page !== undefined) return found.page;
  const {
    g: ctx,
    record: { record, status },
  } = found;
  if (status.remaining === 0 || isOpenReceipt(record.data.split)) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader
          title={t.common.refund}
          backTo={`/expenses/${record.id}`}
          backLabel={t.common.back}
        />
        <Notice role="status">{t.refunds.step.notRefundable}</Notice>
      </section>
    );
  }
  return <RefundStep key={record.id} ctx={ctx} record={record} remaining={status.remaining} />;
}

interface RefundStepProps {
  ctx: GroupView;
  record: ExpenseRecord;
  remaining: number;
}

function RefundStep({ ctx, record, remaining }: RefundStepProps) {
  const navigate = useNavigate();
  const { state } = ctx;
  const { data } = record;
  const { currency } = data;
  const s = t.refunds.step;
  const today = dateInZone(ctx.timeZone);
  const [draft, setDraft] = useState(() => newRefundDraft(remaining, currency, today));
  const patch = (change: Partial<RefundDraft>) => setDraft((d) => ({ ...d, ...change }));
  const view = refundView(state, record, remaining, draft);
  const money = (n: number) => formatAmount(n, currency);
  const back = `/expenses/${record.id}`;

  const saving = useSubmit(notSaved, () => {
    const request = view.request;
    if (request === null) return view.value === null ? FIELD_IDS.amount : null;
    return async () => {
      await refundExpense({ groupId: ctx.groupId, memberId: ctx.memberId }, record.id, request);
      navigateUp(navigate, back);
    };
  });
  const errors = refundErrors(view, draft, saving.attempted, { remaining, currency });

  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.refund} backTo={back} backLabel={t.common.back} />
      <form className="stack" onSubmit={saving.onSubmit} noValidate>
        <div className="amount-hero">
          <MoneyField
            id={FIELD_IDS.amount}
            hero
            label={s.amount}
            unit=""
            prefix={currencySymbol(currency)}
            placeholder="0.00"
            hint={s.amountHint}
            value={draft.amount}
            onChange={(amount) => patch({ amount })}
            error={errors.amount}
          />
        </div>
        <p className="field__hint">{s.context(data.title, money(data.amount), money(remaining))}</p>

        <Card id="refund-details-title" title={t.expenses.form.details}>
          <Rows>
            <DateRow
              id={FIELD_IDS.date}
              label={t.common.date}
              date={draft.date}
              error={errors.date}
              today={today}
              state={state}
              onDate={(date) => patch({ date })}
            />
            <TextRow
              id={FIELD_IDS.note}
              label={t.common.note}
              value={draft.note}
              placeholder={s.noteHint}
              error={errors.note}
              onChange={(note) => patch({ note })}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            { id: FIELD_IDS.date, error: errors.date },
            { id: FIELD_IDS.note, value: draft.note, error: errors.note },
          ])}
        />

        <Receivers
          state={state}
          payers={data.payers}
          currency={currency}
          receivers={draft.receivers}
          view={view}
          money={money}
          onReceivers={(receivers) => patch({ receivers })}
        />

        <Notice tone="error" role="alert">
          {saving.problem && s.failed}
        </Notice>
        <div className="form-actions">
          <button type="submit" className="button button--block" disabled={saving.busy}>
            {saving.busy ? t.common.saving : s.save}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Who got the money back: the payers in proportion, or picked by hand in a Paid by card. */
function Receivers(props: {
  state: ProjectionState;
  payers: ExpenseRecord['data']['payers'];
  currency: string;
  receivers: PaidBy | null;
  view: RefundView;
  money: (n: number) => string;
  onReceivers: (receivers: PaidBy | null) => void;
}) {
  const { state, receivers, view } = props;
  const s = t.refunds.step;
  if (receivers === null) {
    return (
      <DefaultReceivers
        preview={view.preview}
        state={state}
        money={props.money}
        onChange={() => props.onReceivers(receiversFromPayers(props.payers))}
      />
    );
  }
  return (
    <>
      <PayersCard
        {...payersCard(receivers, view.members, props.onReceivers)}
        evaluation={view.evaluation}
        total={view.total}
        currency={props.currency}
        absent={NO_ABSENT}
        tones={memberTones(state)}
        addable={selectableMembers(state)}
        pickerId={FIELD_IDS.receiver}
        label={s.backTo}
        error={null}
      />
      <button
        type="button"
        className="button button--secondary"
        onClick={() => props.onReceivers(null)}
      >
        {s.sameAsPaid}
      </button>
    </>
  );
}

interface DefaultReceiversProps {
  preview: readonly { member_id: string; amount: number }[];
  state: ProjectionState;
  money: (n: number) => string;
  onChange: () => void;
}

/** "Back to": the payers in proportion, with "Change who got it". */
function DefaultReceivers({ preview, state, money, onChange }: DefaultReceiversProps) {
  const s = t.refunds.step;
  return (
    <Card
      id="refund-back-to"
      title={s.backTo}
      count={t.sheets.split.people(preview.length)}
      action={
        <button
          type="button"
          className="split-card__preset"
          aria-label={s.change}
          onClick={onChange}
        >
          {t.common.change} <span aria-hidden="true">▾</span>
        </button>
      }
    >
      <Rows>
        {preview.map((line) => (
          <Row key={line.member_id} label={memberName(state, line.member_id)}>
            <span className="split-line__amount">{money(-line.amount)}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}
