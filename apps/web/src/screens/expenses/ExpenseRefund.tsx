import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { isOpenReceipt, refundStatus } from '@balance/core';
import { MAX_YEAR, MIN_YEAR } from '@balance/schema';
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
import { PaidByField } from './PaidByField';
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
        <PageHeader title={s.title} backTo={back} backLabel={t.expenses.common.back} />
        <Notice role="status">{s.notRefundable}</Notice>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={s.title} backTo={back} backLabel={t.expenses.common.back} />
      <p>{s.context(data.title, money(data.amount), money(remaining))}</p>
      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <MoneyField
          id={FIELD_IDS.amount}
          large
          label={s.amount}
          unit={currency}
          hint={s.amountHint}
          value={amount}
          onChange={setAmount}
          error={amountError}
        />

        <DateField value={date} onChange={setDate} error={attempted ? dateError : null} />
        <NoteField value={note} onChange={setNote} error={noteError} />

        {receivers === null ? (
          <DefaultReceivers
            preview={preview}
            state={state}
            money={money}
            onChange={() => setReceivers(receiversFromPayers(data.payers))}
          />
        ) : (
          <>
            <PaidByField
              value={receivers}
              evaluation={evaluation}
              total={total}
              currency={currency}
              groupMemberIds={groupMemberIds}
              members={members}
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
            {busy ? s.saving : s.save}
          </button>
        </div>
      </form>
    </section>
  );
}

interface TextFieldProps {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}

function DateField({ value, onChange, error }: TextFieldProps) {
  const errorId = `${FIELD_IDS.date}-error`;
  return (
    <div className="field">
      <label className="field__label" htmlFor={FIELD_IDS.date}>
        {t.refunds.step.date}
      </label>
      <input
        id={FIELD_IDS.date}
        className="input"
        type="date"
        min={`${MIN_YEAR}-01-01`}
        max={`${MAX_YEAR}-12-31`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p id={errorId} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function NoteField({ value, onChange, error }: TextFieldProps) {
  const s = t.refunds.step;
  const errorId = `${FIELD_IDS.note}-error`;
  return (
    <div className="field">
      <label className="field__label" htmlFor={FIELD_IDS.note}>
        {s.note}
      </label>
      <input
        id={FIELD_IDS.note}
        className="input"
        value={value}
        autoComplete="off"
        placeholder={s.noteHint}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p id={errorId} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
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
    <section className="card" aria-labelledby="refund-back-to">
      <div className="card__head">
        <h2 id="refund-back-to" className="card__title">
          {s.backTo}
        </h2>
        <button type="button" className="button button--secondary" onClick={onChange}>
          {s.change}
        </button>
      </div>
      {preview.length > 0 ? (
        <ul className="card__rows" aria-labelledby="refund-back-to">
          {preview.map((line) => (
            <li key={line.member_id} className="card__row">
              {s.receiver(memberName(state, line.member_id), money(-line.amount))}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
