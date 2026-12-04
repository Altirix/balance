import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { ExpenseRecord } from '@balance/core';
import { MAX_TITLE_LENGTH, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { addExpense, updateExpense } from '../../features/expenses/actions';
import { FIXED_CATEGORIES } from '../../features/expenses/categories';
import {
  buildExpensePayload,
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../../features/expenses/expense-draft';
import { amountToInputText, formatAmount } from '../../features/expenses/format';
import {
  activeMembersOn,
  initialOf,
  membersForSplit,
  memberName,
  selectableMembers,
} from '../../features/expenses/members';
import {
  enterSeveral,
  leadPayer,
  newPayersDraft,
  type PayersDraft,
} from '../../features/expenses/payers-draft';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { namesByAmount } from '../../features/expenses/view';
import { Avatar, MoneyField, Notice, Switch } from './fields';
import { amountMessage, payersProblem, splitProblem, titleMessage } from './messages';
import { PayersField } from './PayersField';
import { SplitEditor } from './SplitEditor';
import { NotFound } from './NotFound';
import type { SplitDraft } from '../../features/expenses/split-draft';

/** Route "/group/add". */
export function AddExpense() {
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  return <ExpenseForm ctx={ctx} />;
}

/** Route "/expenses/:expenseId/edit". */
export function EditExpense() {
  const { expenseId = '' } = useParams();
  const ctx = useExpenseScreenContext();
  if (ctx === null) return null;
  const record = ctx.state.expenses[expenseId];
  if (record === undefined || record.deleted) return <NotFound />;
  if (record.data.currency !== ctx.currency) {
    return (
      <section aria-labelledby="screen-title">
        <h1 id="screen-title">{t.expenses.form.titleEdit}</h1>
        <Notice>{t.expenses.common.otherCurrencyNotice}</Notice>
      </section>
    );
  }
  return <ExpenseForm key={record.id} ctx={ctx} expense={record} />;
}

interface ExpenseFormProps {
  ctx: ExpenseScreenContext;
  /** The saved expense when editing. */
  expense?: ExpenseRecord;
}

/** First and last date the date field accepts (same range as the schema). */
const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

const FIELD_IDS = {
  amount: 'expense-amount',
  title: 'expense-title',
  date: 'expense-date',
  payer: 'expense-payer',
  split: 'expense-split-edit',
} as const;

function initialDraft(ctx: ExpenseScreenContext, expense?: ExpenseRecord): ExpenseDraft {
  if (expense) return draftFromExpense(expense.data, ctx.currency);
  const date = dateInZone(ctx.timeZone);
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return newExpenseDraft({
    date,
    payerId,
    participantIds: activeMembersOn(ctx.state, date).map((m) => m.id),
  });
}

/** Add or edit expense (wireframe wf-add-expense). The split editor is a second view. */
export function ExpenseForm({ ctx, expense }: ExpenseFormProps) {
  const navigate = useNavigate();
  const f = t.expenses.form;
  const [draft, setDraft] = useState<ExpenseDraft>(() => initialDraft(ctx, expense));
  const [view, setView] = useState<'form' | 'split'>('form');
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The version the form opened with. A later change from another device makes a conflict (D07).
  const baseVersion = useRef(expense?.version ?? 0);

  const { state, currency } = ctx;
  const groupMemberIds = useMemo(() => Object.keys(state.members), [state.members]);
  const payers = useMemo(() => selectableMembers(state), [state]);
  // The list of payers also shows a payer who is no longer selectable, so no line is lost.
  const payerOptions = useMemo(() => {
    const extra = Object.keys(draft.payers.amounts).filter(
      (id) => !payers.some((m) => m.id === id),
    );
    return [...payers, ...extra.map((id) => ({ id, name: memberName(state, id) }))];
  }, [payers, draft.payers.amounts, state]);
  const evaluation = useMemo(
    () => evaluateExpense(draft, { currency, groupMemberIds }),
    [draft, currency, groupMemberIds],
  );
  const today = dateInZone(ctx.timeZone);

  const patch = (change: Partial<ExpenseDraft>) => setDraft((d) => ({ ...d, ...change }));

  const setSeveral = (several: boolean) => {
    if (several) {
      patch({ payers: enterSeveral(draft.payerId, evaluation.total, currency) });
      return;
    }
    // Back to one payer: the payer who paid most gets the whole amount.
    patch({
      payerId: leadPayer(draft.payers, currency) ?? draft.payerId,
      payers: newPayersDraft(),
    });
  };

  const changeDate = (date: string) => {
    if (draft.splitTouched) return patch({ date });
    patch({
      date,
      split: {
        ...draft.split,
        included: activeMembersOn(state, date).map((m) => m.id),
      },
    });
  };

  const applySplit = (split: SplitDraft, receiptTotal: number | null) => {
    setDraft((d) => ({
      ...d,
      split,
      splitTouched: true,
      // The Item method sets the amount to the receipt total (I14).
      ...(receiptTotal === null
        ? {}
        : { amount: amountToInputText(receiptTotal, currency), refund: false }),
    }));
    setView('form');
  };

  const amountError =
    evaluation.amountError &&
    (attempted || draft.amount.trim() !== '') &&
    (attempted || evaluation.amountError.error !== 'empty')
      ? amountMessage(evaluation.amountError.error, evaluation.amountError.digits, currency)
      : null;
  const titleError =
    attempted && evaluation.titleError ? titleMessage(evaluation.titleError) : null;
  const dateError = attempted && evaluation.dateError ? f.errors.date : null;
  const payerError = attempted && evaluation.payerError ? f.errors.payer : null;
  const payersEvaluation = evaluation.payers;
  const payersReason =
    payersEvaluation !== null && evaluation.total !== null && !payersEvaluation.valid
      ? payersProblem(payersEvaluation, currency, true)
      : null;
  const splitError =
    evaluation.total !== null || draft.split.method === 'item'
      ? splitProblem(evaluation.split, currency)
      : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    setFailed(false);
    if (!evaluation.valid) {
      const first = evaluation.amountError
        ? FIELD_IDS.amount
        : evaluation.titleError
          ? FIELD_IDS.title
          : evaluation.dateError
            ? FIELD_IDS.date
            : evaluation.payerError
              ? FIELD_IDS.payer
              : FIELD_IDS.split;
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    try {
      const payload = buildExpensePayload(draft, { currency, groupMemberIds }, expense?.data);
      const who = { groupId: ctx.groupId, memberId: ctx.memberId };
      if (expense) {
        await updateExpense(who, expense.id, baseVersion.current, payload);
        void navigate(`/expenses/${expense.id}`, { replace: true });
      } else {
        await addExpense(who, payload);
        void navigate('/expenses', { replace: true });
      }
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (view === 'split') {
    const alsoIds = draft.split.included;
    return (
      <SplitEditor
        initial={draft.split}
        total={evaluation.total}
        refund={draft.refund}
        currency={currency}
        groupMemberIds={groupMemberIds}
        members={membersForSplit(state, draft.date, alsoIds)}
        dateLabel={formatShortDate(draft.date, today)}
        payerName={
          payersEvaluation === null
            ? memberName(state, draft.payerId)
            : f.payers.names(namesByAmount(state, payersEvaluation.amounts))
        }
        onApply={applySplit}
        onCancel={() => setView('form')}
      />
    );
  }

  const shares = evaluation.split.shares;
  const methodLabel = t.expenses.methods[draft.split.method];

  const dateField = (
    <div className="field">
      <label className="field__label" htmlFor={FIELD_IDS.date}>
        {f.date}
      </label>
      <input
        id={FIELD_IDS.date}
        className="input"
        type="date"
        min={MIN_DATE}
        max={MAX_DATE}
        value={draft.date}
        onChange={(e) => changeDate(e.target.value)}
        aria-invalid={dateError ? true : undefined}
        aria-describedby={dateError ? `${FIELD_IDS.date}-error` : undefined}
      />
      {dateError ? (
        <p id={`${FIELD_IDS.date}-error`} className="field__error">
          {dateError}
        </p>
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby="screen-title">
      <div className="screen-top">
        <button
          type="button"
          className="button button--secondary screen-top__back"
          aria-label={t.expenses.common.back}
          onClick={() => void navigate(-1)}
        >
          {'‹'}
        </button>
        <h1 id="screen-title">{expense ? f.titleEdit : f.titleAdd}</h1>
      </div>

      <form className="stack" onSubmit={(e) => void save(e)} noValidate>
        <div className="amount-row">
          <div className="amount-row__amount">
            <MoneyField
              id={FIELD_IDS.amount}
              large
              label={f.amount}
              unit=""
              hint={f.amountHint}
              value={draft.amount}
              onChange={(amount) => patch({ amount })}
              error={amountError}
            />
          </div>
          <div className="field amount-row__currency">
            <label className="field__label" htmlFor="expense-currency">
              {f.currency}
            </label>
            <select
              id="expense-currency"
              className="input"
              disabled
              value={currency}
              aria-describedby="expense-currency-hint"
            >
              <option value={currency}>{currency}</option>
            </select>
          </div>
        </div>
        <p id="expense-currency-hint" className="field__hint amount-row__hint">
          {f.currencyHint}
        </p>

        <Switch
          label={f.refund}
          hint={f.refundHint}
          checked={draft.refund}
          onChange={(refund) => patch({ refund })}
        />

        <div className="field">
          <label className="field__label" htmlFor={FIELD_IDS.title}>
            {f.description}
          </label>
          <input
            id={FIELD_IDS.title}
            className="input"
            value={draft.title}
            maxLength={MAX_TITLE_LENGTH}
            autoComplete="off"
            onChange={(e) => patch({ title: e.target.value })}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={`${FIELD_IDS.title}-hint${titleError ? ` ${FIELD_IDS.title}-error` : ''}`}
          />
          <p id={`${FIELD_IDS.title}-hint`} className="field__hint">
            {f.descriptionHint}
          </p>
          {titleError ? (
            <p id={`${FIELD_IDS.title}-error`} className="field__error">
              {titleError}
            </p>
          ) : null}
        </div>

        {draft.payers.several ? (
          dateField
        ) : (
          <div className="two-col">
            <div className="field">
              <label className="field__label" htmlFor={FIELD_IDS.payer}>
                {f.paidBy}
              </label>
              <select
                id={FIELD_IDS.payer}
                className="input"
                value={draft.payerId}
                onChange={(e) => patch({ payerId: e.target.value })}
                aria-invalid={payerError ? true : undefined}
                aria-describedby={payerError ? `${FIELD_IDS.payer}-error` : undefined}
              >
                {payers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              {payerError ? (
                <p id={`${FIELD_IDS.payer}-error`} className="field__error">
                  {payerError}
                </p>
              ) : null}
            </div>
            {dateField}
          </div>
        )}

        <Switch
          label={f.payers.several}
          hint={f.payers.severalHint}
          checked={draft.payers.several}
          onChange={setSeveral}
        />
        {payersEvaluation !== null ? (
          <PayersField
            draft={draft.payers}
            evaluation={payersEvaluation}
            total={evaluation.total}
            currency={currency}
            groupMemberIds={groupMemberIds}
            members={payerOptions}
            onChange={(next: PayersDraft) => patch({ payers: next })}
          />
        ) : null}

        <fieldset className="fieldset">
          <legend className="fieldset__legend">{f.category}</legend>
          <div className="chip-row">
            {FIXED_CATEGORIES.map((c) => (
              <label key={c.key} className="chip chip--choice">
                <input
                  type="radio"
                  className="chip__input"
                  name="expense-category"
                  value={c.id}
                  checked={draft.categoryId === c.id}
                  onChange={() => patch({ categoryId: c.id })}
                />
                <span className="chip__label">{t.expenses.categories[c.key]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <section className="card" aria-labelledby="split-card-title">
          <div className="card__head">
            <h2 id="split-card-title" className="card__title">
              {f.splitSummary(methodLabel)}
            </h2>
            <button
              id={FIELD_IDS.split}
              type="button"
              className="button button--secondary"
              aria-label={f.splitEditLabel}
              aria-describedby={splitError ? 'split-card-error' : undefined}
              onClick={() => setView('split')}
            >
              {f.splitEdit}
            </button>
          </div>
          <p className="field__hint">
            {draft.splitTouched
              ? f.splitCustomNote
              : f.splitDefaultNote(formatShortDate(draft.date, today))}
          </p>
          {shares !== null ? (
            <ul className="card__rows" aria-label={f.sharesLabel}>
              {shares
                .filter((s) => s.amount !== 0)
                .map((s) => (
                  <li key={s.member_id} className="card__row">
                    <span className="card__who">
                      <Avatar letter={initialOf(memberName(state, s.member_id))} />
                      {memberName(state, s.member_id)}
                    </span>
                    <span>{formatAmount(s.amount, currency)}</span>
                  </li>
                ))}
            </ul>
          ) : evaluation.total === null && draft.split.method !== 'item' ? (
            <p className="field__hint">{t.expenses.split.amountNote}</p>
          ) : null}
          {splitError ? (
            <p id="split-card-error" className="field__error">
              {splitError}
            </p>
          ) : null}
        </section>

        {attempted && !evaluation.valid ? (
          <Notice tone="error" role="alert">
            {f.fixErrors}
          </Notice>
        ) : null}
        {failed ? (
          <Notice tone="error" role="alert">
            {f.saveFailed}
          </Notice>
        ) : null}

        {payersReason ? (
          <p id="save-blocked" className="field__error">
            {f.payers.saveBlocked(payersReason)}
          </p>
        ) : null}
        <button
          type="submit"
          className="button button--block"
          disabled={busy || payersReason !== null}
          aria-describedby={payersReason ? 'save-blocked' : undefined}
        >
          {busy ? f.saving : f.save}
        </button>
      </form>
    </section>
  );
}
