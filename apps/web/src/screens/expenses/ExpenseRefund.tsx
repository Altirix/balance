import { useMemo, useState, type FormEvent } from 'react';
import { Card, Row, Rows } from '../../components/Card';
import { useNavigate, useParams } from '../../app/router';
import { isOpenReceipt, refundStatus } from '@balance/core';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { refundExpense } from '../../features/expenses/actions';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { memberName, selectableMembers } from '../../features/expenses/members';
import { parseAmountText } from '../../features/expenses/money-input';
import { evaluatePayers, type PaidBy } from '../../features/expenses/payers-draft';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { navigateUp } from '../../features/navigation/up';
import { MoneyField, Notice } from './fields';
import { NotFound } from './NotFound';
import { PayersCard } from './PayersCard';
import { memberTones } from '../../group/local';
import { currencySymbol } from '../../features/currency/format';
import { DateRow, RowError } from './DetailsCard';
import '../../styles/details-card.css';

const NO_ABSENT: ReadonlyMap<string, string | null> = new Map();
import { defaultReceivers, receiversFromPayers, refundErrors, refundRequest } from './refund-form';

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
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  const status = refundStatus(ctx.state, expenseId);
  if (record === undefined || status === null) return <NotFound />;
  return (
    <RefundStep
      key={record.id}
      ctx={ctx}
      expenseId={record.id}
      remaining={status.remaining}
      openReceipt={isOpenReceipt(record.data.split)}
    />
  );
}

interface RefundStepProps {
  ctx: NonNullable<ReturnType<typeof useExpenseScreenContext>>;
  expenseId: string;
  remaining: number;
  openReceipt: boolean;
}

function RefundStep({ ctx, expenseId, remaining, openReceipt }: RefundStepProps) {
  const navigate = useNavigate();
  const { state } = ctx;
  const record = state.expenses[expenseId];
  const data = record?.data;
  const currency = data?.currency ?? ctx.currency;
  const s = t.refunds.step;
  const today = dateInZone(ctx.timeZone);
  const [amount, setAmount] = useState(() => amountToInputText(remaining, currency));
  const [date, setDate] = useState(() => dateInZone(ctx.timeZone));
  const [note, setNote] = useState('');
  // Null: back to the payers in proportion. Otherwise the receivers picked by hand.
  const [receivers, setReceivers] = useState<PaidBy | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const parsed = parseAmountText(amount, currency);
  const value = parsed.ok && parsed.amount <= remaining ? parsed.amount : null;
  // Refunds count as money paid back: the payers' lines are negative.
  const total = value === null ? null : -value;
  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const members = useMemo(() => {
    const live = selectableMembers(state);
    const extra = (data?.payers ?? [])
      .map((p) => p.member_id)
      .filter((id) => !live.some((m) => m.id === id));
    return [...live, ...extra.map((id) => ({ id, name: memberName(state, id) }))];
  }, [state, data?.payers]);
  const evaluation =
    receivers !== null && receivers.payers.several
      ? evaluatePayers(receivers.payers, {
          total,
          currency,
          groupMemberIds,
        })
      : null;

  if (record === undefined || data === undefined) return <NotFound />;
  const money = (n: number) => formatAmount(n, currency);
  const back = `/expenses/${expenseId}`;

  const noteText = note.trim();
  const { noteError, dateError, amountError } = refundErrors({
    amount,
    value,
    attempted,
    date,
    noteText,
    remainingText: money(remaining),
  });
  const request = () =>
    refundRequest({ value, date, noteText, noteError, dateError, receivers, evaluation });
  const preview =
    receivers === null ? defaultReceivers(state, expenseId, value, date, dateError) : [];

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    const ready = request();
    if (ready === null) {
      if (value === null) document.getElementById(FIELD_IDS.amount)?.focus();
      return;
    }
    setBusy(true);
    try {
      await refundExpense({ groupId: ctx.groupId, memberId: ctx.memberId }, expenseId, ready);
      navigateUp(navigate, back);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (remaining === 0 || openReceipt) {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.common.refund} backTo={back} backLabel={t.common.back} />
        <Notice role="status">{s.notRefundable}</Notice>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.refund} backTo={back} backLabel={t.common.back} />
      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-hero">
          <MoneyField
            id={FIELD_IDS.amount}
            hero
            label={s.amount}
            unit=""
            prefix={currencySymbol(currency)}
            placeholder="0.00"
            hint={s.amountHint}
            value={amount}
            onChange={setAmount}
            error={amountError}
          />
        </div>
        <p className="field__hint">{s.context(data.title, money(data.amount), money(remaining))}</p>

        <Card id="refund-details-title" title={t.expenses.form.details}>
          <Rows>
            <DateRow
              id={FIELD_IDS.date}
              date={date}
              error={attempted ? dateError : null}
              today={today}
              state={state}
              onDate={setDate}
            />
            <RowError id={FIELD_IDS.date} error={attempted ? dateError : null} />
            <li className="split-line details-card__row">
              <label className="split-line__name" htmlFor={FIELD_IDS.note}>
                {t.common.note}
              </label>
              <input
                id={FIELD_IDS.note}
                className="details-card__input"
                value={note}
                autoComplete="off"
                placeholder={s.noteHint}
                aria-invalid={noteError ? true : undefined}
                aria-describedby={noteError ? `${FIELD_IDS.note}-error` : undefined}
                onChange={(e) => setNote(e.target.value)}
              />
            </li>
            <RowError id={FIELD_IDS.note} error={noteError} />
          </Rows>
        </Card>

        {receivers === null ? (
          <DefaultReceivers
            preview={preview}
            state={state}
            money={money}
            onChange={() => setReceivers(receiversFromPayers(data.payers))}
          />
        ) : (
          <>
            <PayersCard
              value={receivers}
              evaluation={evaluation}
              total={total}
              currency={currency}
              members={members}
              absent={NO_ABSENT}
              tones={memberTones(state)}
              addable={selectableMembers(state)}
              pickerId={FIELD_IDS.receiver}
              label={s.backTo}
              error={null}
              onChange={setReceivers}
            />
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setReceivers(null)}
            >
              {s.sameAsPaid}
            </button>
          </>
        )}

        {failed ? (
          <Notice tone="error" role="alert">
            {s.failed}
          </Notice>
        ) : null}
        <div className="form-actions">
          <button type="submit" className="button button--block" disabled={busy}>
            {busy ? t.common.saving : s.save}
          </button>
        </div>
      </form>
    </section>
  );
}

interface DefaultReceiversProps {
  preview: readonly { member_id: string; amount: number }[];
  state: RefundStepProps['ctx']['state'];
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
