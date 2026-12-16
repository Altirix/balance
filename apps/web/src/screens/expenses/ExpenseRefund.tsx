import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { isOpenReceipt, planRefund, refundStatus, type RefundRequest } from '@balance/core';
import { IsoDate, MAX_NOTE_LENGTH, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { refundExpense } from '../../features/expenses/actions';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import { memberName, selectableMembers } from '../../features/expenses/members';
import { parseAmountText } from '../../features/expenses/money-input';
import {
  evaluatePayers,
  leadPayer,
  newPayersDraft,
  type PaidBy,
} from '../../features/expenses/payers-draft';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { navigateUp } from '../../features/navigation/up';
import { MoneyField, Notice } from './fields';
import { NotFound } from './NotFound';
import { PaidByField } from './PaidByField';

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
          total: value === null ? null : -value,
          currency,
          groupMemberIds,
        })
      : null;

  if (record === undefined || data === undefined) return <NotFound />;
  const money = (n: number) => formatAmount(n, currency);
  const back = `/expenses/${expenseId}`;

  /** What the receivers give core, or null while the hand-picked list does not add up. */
  const chosen = (): RefundRequest['receivers'] | null => {
    if (receivers === null || value === null) return undefined;
    if (!receivers.payers.several) return [{ member_id: receivers.payerId, amount: value }];
    if (evaluation === null || !evaluation.valid || evaluation.lines === null) return null;
    return evaluation.lines.map((l) => ({ member_id: l.member_id, amount: -l.amount }));
  };
  const noteText = note.trim();
  const noteError = [...noteText].length > MAX_NOTE_LENGTH ? s.errors.note(MAX_NOTE_LENGTH) : null;
  const dateError = IsoDate.safeParse(date).success ? null : s.errors.date;
  const amountError =
    value === null && (attempted || amount.trim() !== '')
      ? s.errors.amount(money(remaining))
      : null;
  const request = (): RefundRequest | null => {
    const who = chosen();
    if (value === null || who === null || noteError !== null || dateError !== null) return null;
    return {
      amount: value,
      date,
      note: noteText === '' ? null : noteText,
      ...(who === undefined ? {} : { receivers: who }),
    };
  };
  // The default receivers, as core will store them.
  let preview: { member_id: string; amount: number }[] = [];
  if (receivers === null && value !== null && dateError === null) {
    try {
      preview = planRefund(state, expenseId, { amount: value, date, note: null }).payers;
    } catch {
      preview = [];
    }
  }

  const startChange = () => {
    const lead = leadPayer(data.payers) ?? data.payers[0]?.member_id ?? '';
    const several = data.payers.length > 1;
    setReceivers({
      payerId: lead,
      payers: several
        ? { several: true, included: data.payers.map((p) => p.member_id), amounts: {} }
        : newPayersDraft(),
    });
  };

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

        <div className="field">
          <label className="field__label" htmlFor={FIELD_IDS.date}>
            {s.date}
          </label>
          <input
            id={FIELD_IDS.date}
            className="input"
            type="date"
            min={`${MIN_YEAR}-01-01`}
            max={`${MAX_YEAR}-12-31`}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={dateError && attempted ? true : undefined}
            aria-describedby={dateError && attempted ? `${FIELD_IDS.date}-error` : undefined}
          />
          {dateError && attempted ? (
            <p id={`${FIELD_IDS.date}-error`} className="field__error">
              {dateError}
            </p>
          ) : null}
        </div>

        <div className="field">
          <label className="field__label" htmlFor={FIELD_IDS.note}>
            {s.note}
          </label>
          <input
            id={FIELD_IDS.note}
            className="input"
            value={note}
            autoComplete="off"
            placeholder={s.noteHint}
            onChange={(e) => setNote(e.target.value)}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${FIELD_IDS.note}-error` : undefined}
          />
          {noteError ? (
            <p id={`${FIELD_IDS.note}-error`} className="field__error">
              {noteError}
            </p>
          ) : null}
        </div>

        {receivers === null ? (
          <section className="card" aria-labelledby="refund-back-to">
            <div className="card__head">
              <h2 id="refund-back-to" className="card__title">
                {s.backTo}
              </h2>
              <button type="button" className="button button--secondary" onClick={startChange}>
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
        ) : (
          <>
            <PaidByField
              value={receivers}
              evaluation={evaluation}
              total={value === null ? null : -value}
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
