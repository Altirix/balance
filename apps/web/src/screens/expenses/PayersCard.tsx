import { useState, type ReactNode } from 'react';
import { CloseIcon, PlusIcon } from '../../components/icons';
import { currencySymbol } from '../../features/currency/format';
import { formatAmount } from '../../features/expenses/format';
import type { MemberOption } from '../../features/expenses/members';
import { cleanAmountText } from '../../features/expenses/money-input';
import {
  addPayer,
  payerAmountText,
  payerIdsOf,
  removePayer,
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
  /** With one payer left and no one being added, the form goes back to the one Paid by field. */
  onClose: () => void;
}

/**
 * The Paid by card (board AddExpenseMore): "Paid by · N people" and what is paid of the amount,
 * a row per payer with their amount and ×, and "+ Add a payer" with a chip per member who does
 * not pay yet. Each payer starts with an equal part; typing an amount pins it and the others
 * share the rest; clearing it unpins it.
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
  const remove = (id: string) => {
    const next = removePayer(value, id, order);
    props.onChange(next);
    if (!next.payers.several) props.onClose();
  };

  return (
    <section className="split-card payers-card" aria-labelledby="payers-card-title">
      <div className="split-card__head">
        <h2 id="payers-card-title" className="split-card__title">
          {t.expenses.form.paidBy}{' '}
          <span className="split-card__count">· {t.sheets.split.people(ids.length)}</span>
        </h2>
        {several ? <PaidOf {...props} evaluation={evaluation} /> : null}
      </div>
      <ul aria-label={p.names(ids.map(nameOf))} className="split-card__rows">
        {ids.map((id) => (
          <li key={id} className="split-line">
            <span className="split-line__who">
              <span className="split-line__name">{nameOf(id)}</span>
            </span>
            {several ? (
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
            {/* With one payer the x closes the card: back to the one Paid by field. */}
            <button
              type="button"
              className="split-line__remove"
              aria-label={several ? p.remove(nameOf(id)) : p.keepOne}
              onClick={() => (several ? remove(id) : props.onClose())}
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

interface PaidAndDateProps {
  value: PaidBy;
  evaluation: PayersEvaluation | null;
  total: number | null;
  currency: string;
  members: readonly MemberOption[];
  addable: readonly MemberOption[];
  onChange: (value: PaidBy) => void;
  /** The one Paid by field. */
  single: ReactNode;
  /** The Date field. */
  date: ReactNode;
}

/**
 * One payer: Paid by and Date side by side, then "+ Add a payer" (board AddExpense). Two or more,
 * or a payer being added: Date on its own row, then the Paid by card (board AddExpenseMore).
 */
export function PaidAndDate(props: PaidAndDateProps) {
  const [open, setOpen] = useState(false);
  if (props.value.payers.several || open) {
    return (
      <>
        {props.date}
        <PayersCard {...props} onClose={() => setOpen(false)} />
      </>
    );
  }
  const canAdd = props.addable.some((m) => m.id !== props.value.payerId);
  return (
    <>
      <div className="paid-date">
        {props.single}
        {props.date}
      </div>
      {canAdd ? (
        <button type="button" className="add-payer" onClick={() => setOpen(true)}>
          <PlusIcon className="icon" />
          {t.expenses.form.payers.addPayer}
        </button>
      ) : null}
    </>
  );
}
