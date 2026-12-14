import { useState } from 'react';
import { ChevronDownIcon, CloseIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { formatAmount } from '../../features/expenses/format';
import type { MemberOption } from '../../features/expenses/members';
import { cleanAmountText } from '../../features/expenses/money-input';
import {
  addPayer,
  payerAmountText,
  payerIdsOf,
  removePayer,
  replacePayer,
  setPayerAmount,
  type PaidBy,
  type PayersEvaluation,
} from '../../features/expenses/payers-draft';
import { t } from '../../i18n';
import { payersProblem } from './messages';
import '../../styles/split-card.css';
import '../../styles/payers-card.css';

interface PayersCardProps {
  value: PaidBy;
  /** The check of the payers, or null while there is one payer. */
  evaluation: PayersEvaluation | null;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  /** The expense currency: payer amounts are in it (G120). */
  currency: string;
  /** Every member who can show as a payer, in order. */
  members: readonly MemberOption[];
  /** Members who can be added as a payer now. */
  addable: readonly MemberOption[];
  onChange: (value: PaidBy) => void;
  /** ID of the one payer's picker, so the form can move focus to it on an error. */
  pickerId: string;
  /** Why the one payer is not valid, or null. */
  error: string | null;
}

/**
 * The Paid by card (boards AddExpense, AddExpenseMore). One payer: "Paid by · 1 person" and a row
 * "Marta  €38.00 ▾" that picks who paid (G122). Two or more: what is paid of the amount, a row per
 * payer with their amount and ×. Then "Add a payer:" with a chip per member who does not pay yet.
 * Each payer starts with an equal part; typing an amount pins it and the others share the rest;
 * clearing it unpins it.
 */
export function PayersCard(props: PayersCardProps) {
  const { value, evaluation, currency, members } = props;
  const p = t.expenses.form.payers;
  const order = members.map((m) => m.id);
  const ids = payerIdsOf(value, order);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? id;
  const candidates = props.addable.filter((m) => !ids.includes(m.id));
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const several = value.payers.several && evaluation !== null && ids.length > 1;
  const symbol = currencySymbol(currency);

  const add = (id: string) => props.onChange(addPayer(value, id, order));
  const remove = (id: string) => props.onChange(removePayer(value, id, order));

  return (
    <section className="split-card payers-card">
      <div className="split-card__head">
        <h2 id="payers-card-title" className="split-card__title">
          {t.expenses.form.paidBy}{' '}
          <span className="split-card__count">· {t.sheets.split.people(ids.length)}</span>
        </h2>
        {several ? <PaidOf {...props} evaluation={evaluation} /> : null}
      </div>
      <ul aria-label={p.names(ids.map(nameOf))} className="split-card__rows">
        {several ? null : <OnePayer {...props} id={ids[0] ?? ''} order={order} />}
        {(several ? ids : []).map((id) => (
          <li key={id} className="split-line">
            <span className="split-line__who">
              <span className="split-line__name">{nameOf(id)}</span>
            </span>
            {evaluation !== null ? (
              <label className="split-line__money">
                <span aria-hidden="true">{symbol}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={p.amountLabel(nameOf(id))}
                  aria-invalid={evaluation.fieldErrors[id] ? true : undefined}
                  value={payerAmountText(
                    editing,
                    id,
                    value.payers,
                    evaluation.amounts[id],
                    currency,
                  )}
                  onFocus={(e) => {
                    setEditing({ id, text: e.target.value });
                    e.target.select();
                  }}
                  onChange={(e) => {
                    const text = cleanAmountText(e.target.value);
                    setEditing({ id, text });
                    props.onChange({ ...value, payers: setPayerAmount(value.payers, id, text) });
                  }}
                  onBlur={() => setEditing(null)}
                />
              </label>
            ) : null}
            <button
              type="button"
              className="split-line__remove"
              aria-label={p.remove(nameOf(id))}
              onClick={() => remove(id)}
            >
              <CloseIcon className="icon" />
            </button>
          </li>
        ))}
      </ul>
      {several ? <PaidProblem {...props} evaluation={evaluation} /> : null}
      {candidates.length === 0 ? null : (
        <div className="split-card__adding" role="group" aria-label={p.addPayer}>
          <span className="split-card__adding-label" aria-hidden="true">
            {p.addPayerLabel}
          </span>
          {candidates.map((m) => (
            <button
              key={m.id}
              type="button"
              className="cat-chip"
              aria-label={p.addAsPayer(m.name)}
              onClick={() => add(m.id)}
            >
              {t.sheets.split.addOne(m.name)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** "£32.40 of £32.40" on the head line; red while the payers do not add up to the amount. */
function PaidOf(props: PayersCardProps & { evaluation: PayersEvaluation }) {
  const { evaluation, total, currency } = props;
  if (total === null || evaluation.paid === null) return null;
  const ok = evaluation.balance.kind === 'balanced';
  return (
    <span
      id="expense-payers-status"
      role="status"
      className={ok ? 'payers-card__paid' : 'payers-card__paid payers-card__paid--off'}
    >
      {t.expenses.form.payers.cardTotal(
        formatAmount(evaluation.paid, currency),
        formatAmount(Math.abs(total), currency),
      )}
    </span>
  );
}

/** What is to go, too much, or not valid, under the payers. */
function PaidProblem(props: PayersCardProps & { evaluation: PayersEvaluation }) {
  const { evaluation, total, currency } = props;
  const common = t.expenses.common;
  const money = (n: number) => formatAmount(n, currency);
  const problem = payersProblem(evaluation, currency, total !== null);
  const { kind, gap } = evaluation.balance;
  const text =
    kind === 'short'
      ? common.toGo(money(gap))
      : kind === 'over'
        ? common.tooMuch(money(gap))
        : problem;
  if (text === null || text === undefined) return null;
  return <p className="field__error payers-card__problem">{text}</p>;
}

/**
 * The one payer (G122): their name and the whole amount, muted while there is none, and a ▾. The
 * row is a picker: a native select over it changes who paid.
 */
function OnePayer(props: PayersCardProps & { id: string; order: readonly string[] }) {
  const { value, members, id, currency } = props;
  const own = members.find((m) => m.id === id);
  const options = [
    ...(own !== undefined && !props.addable.some((a) => a.id === id) ? [own] : []),
    ...props.addable,
  ];
  const errorId = `${props.pickerId}-error`;
  return (
    <li className="split-line payer-one">
      <span className="split-line__who">
        <span className="split-line__name">{own?.name ?? ''}</span>
      </span>
      <span
        className={
          props.total === null ? 'payer-one__amount payer-one__amount--none' : 'payer-one__amount'
        }
        aria-hidden="true"
      >
        {formatAmount(Math.abs(props.total ?? 0), currency)}
      </span>
      <ChevronDownIcon className="icon payer-one__chevron" />
      <select
        id={props.pickerId}
        className="payer-one__select"
        aria-label={t.expenses.form.paidBy}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={props.error ? errorId : undefined}
        value={id}
        onChange={(e) => props.onChange(replacePayer(value, id, e.target.value, props.order))}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {props.error ? (
        <p id={errorId} className="field__error payer-one__error">
          {props.error}
        </p>
      ) : null}
    </li>
  );
}
