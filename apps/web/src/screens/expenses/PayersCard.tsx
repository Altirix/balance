import { useState } from 'react';
import { AlertCircleIcon, CloseIcon } from '../../components/icons';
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
import { absentLine } from './absent';
import { AddChips } from './AddChips';
import { Dropdown } from '../../components/Dropdown';
import { payersProblem } from './messages';
import { Card } from '../../components/Card';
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
  /** Payers not in the group on the date: the day they left, or null (item 9). */
  absent: ReadonlyMap<string, string | null>;
  /** Avatar tones, for the "Add a payer" sheet. */
  tones: ReadonlyMap<string, number>;
  /** The card title. Default: "Paid by"; a refund says who gets the money back. */
  label?: string;
  /** One payer only, picked in the row (a recurring bill stores one payer): no "Add a payer". */
  single?: boolean;
}

/**
 * The Paid by card (boards AddExpense, AddExpenseMore). One payer: "Paid by · 1 person" and a row
 * "Marta  €38.00 ▾" that picks who paid (G122). Two or more: what is paid of the amount, a row per
 * payer with their amount and ×. Then "Add a payer:" with a chip per member who does not pay yet.
 * Each payer starts with an equal part; typing an amount pins it and the others share the rest;
 * clearing it unpins it.
 */
export function PayersCard(props: PayersCardProps) {
  const { value, evaluation, members } = props;
  const p = t.expenses.form.payers;
  const order = members.map((m) => m.id);
  const ids = payerIdsOf(value, order);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? id;
  const candidates = props.addable.filter((m) => !ids.includes(m.id));
  const [editing, setEditing] = useState<Editing>(null);
  const several = value.payers.several && evaluation !== null && ids.length > 1;

  const add = (more: readonly string[]) =>
    props.onChange(more.reduce((v, id) => addPayer(v, id, order), value));
  const remove = (id: string) => props.onChange(removePayer(value, id, order));

  return (
    <Card
      id="payers-card-title"
      className="payers-card"
      title={props.label ?? t.common.paidBy}
      count={t.sheets.split.people(ids.length)}
      action={several ? <PaidOf {...props} evaluation={evaluation} /> : undefined}
    >
      <ul aria-label={p.names(ids.map(nameOf))} className="split-card__rows">
        {several ? null : <OnePayer {...props} id={ids[0] ?? ''} order={order} />}
        {(several ? ids : []).map((id) => (
          <PayerRow
            key={id}
            {...props}
            id={id}
            name={nameOf(id)}
            evaluation={evaluation}
            editing={editing}
            onEditing={setEditing}
            onRemove={() => remove(id)}
          />
        ))}
      </ul>
      {several ? (
        <PaidProblem {...props} evaluation={evaluation} ids={ids} nameOf={nameOf} />
      ) : null}
      <AddPayers
        candidates={props.single === true ? [] : candidates}
        everyone={members.length}
        tones={props.tones}
        onAdd={add}
      />
    </Card>
  );
}

/** A name with the red line of a payer who is not in the group on the date (as in the split). */
function Who(props: { name: string; absent: ReadonlyMap<string, string | null>; id: string }) {
  return (
    <span className="split-line__who">
      <span className="split-line__name">{props.name}</span>
      {props.absent.has(props.id) ? (
        <span className="split-line__left">{absentLine(props.absent.get(props.id) ?? null)}</span>
      ) : null}
    </span>
  );
}

type Editing = { id: string; text: string } | null;

/** One of several payers: name, amount in the expense currency, ×, and a bad amount's line. */
function PayerRow(
  props: PayersCardProps & {
    id: string;
    name: string;
    evaluation: PayersEvaluation | null;
    editing: Editing;
    onEditing: (editing: Editing) => void;
    onRemove: () => void;
  },
) {
  const { id, value, evaluation, currency } = props;
  const p = t.expenses.form.payers;
  const bad = evaluation?.fieldErrors[id] !== undefined;
  return (
    <li className="split-line">
      <Who name={props.name} absent={props.absent} id={id} />
      {evaluation !== null ? (
        <label className="split-line__money typed-line">
          <span aria-hidden="true">{currencySymbol(currency)}</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={p.amountLabel(props.name)}
            aria-invalid={bad ? true : undefined}
            aria-describedby={bad ? PROBLEM_ID : undefined}
            value={payerAmountText(
              props.editing,
              id,
              value.payers,
              evaluation.amounts[id],
              currency,
            )}
            onFocus={(e) => {
              props.onEditing({ id, text: e.target.value });
              e.target.select();
            }}
            onChange={(e) => {
              const text = cleanAmountText(e.target.value);
              props.onEditing({ id, text });
              props.onChange({ ...value, payers: setPayerAmount(value.payers, id, text) });
            }}
            onBlur={() => props.onEditing(null)}
          />
        </label>
      ) : null}
      <button
        type="button"
        className="split-line__remove"
        aria-label={p.remove(props.name)}
        onClick={props.onRemove}
      >
        <CloseIcon className="icon" />
      </button>
    </li>
  );
}

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

/** "Add a payer:" with a chip per member who does not pay yet; past three, "All N members…". */
function AddPayers(props: {
  candidates: readonly MemberOption[];
  everyone: number;
  tones: ReadonlyMap<string, number>;
  onAdd: (ids: readonly string[]) => void;
}) {
  const p = t.expenses.form.payers;
  if (props.candidates.length === 0) return null;
  return (
    <AddChips
      members={props.candidates}
      everyone={props.everyone}
      counts={NO_COUNTS}
      tones={props.tones}
      label={t.common.addAPayer}
      lead={p.addPayerLabel}
      chipLabel={p.addAsPayer}
      texts={{ title: t.common.addAPayer, lead: p.sheetLead, everyone: null, foot: null }}
      onAdd={props.onAdd}
    />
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
const PROBLEM_ID = 'payers-problem';

/**
 * The problem row under the payer rows, so they never move: "Invalid amount" with the payers whose
 * amount cannot be read (their boxes are outlined red), else what is still to pay or paid too much,
 * the amount in the payer amounts' column.
 */
function PaidProblem(
  props: PayersCardProps & {
    evaluation: PayersEvaluation;
    ids: readonly string[];
    nameOf: (id: string) => string;
  },
) {
  const { evaluation, total, currency } = props;
  const p = t.expenses.form.payers;
  const bad = props.ids.filter((id) => evaluation.fieldErrors[id] !== undefined);
  const { kind, gap } = evaluation.balance;
  const [label, value] =
    bad.length > 0
      ? [p.invalidAmount, p.names(bad.map(props.nameOf))]
      : kind === 'short'
        ? [p.stillToPay, formatAmount(gap, currency)]
        : kind === 'over'
          ? [p.paidTooMuch, formatAmount(gap, currency)]
          : [payersProblem(evaluation, currency, total !== null), null];
  if (label === null) return null;
  return (
    <p id={PROBLEM_ID} className="payers-card__problem">
      <AlertCircleIcon className="icon" />
      <span>{label}</span>
      {value === null ? null : <span className="sr-only">: </span>}
      {value === null ? null : (
        <span
          className={bad.length > 0 ? 'payers-card__problem-names' : 'payers-card__problem-money'}
        >
          {value}
        </span>
      )}
    </p>
  );
}

/**
 * The one payer (G122): their name with a ▾, which opens the app's dropdown under the name to
 * change who paid, and the whole amount on the right, muted while there is none.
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
      <Dropdown
        id={props.pickerId}
        className="payer-one__pick"
        label={t.common.paidBy}
        invalid={Boolean(props.error)}
        describedBy={props.error ? errorId : undefined}
        value={id}
        options={options.map((o) => o.id)}
        name={(o) => options.find((m) => m.id === o)?.name ?? ''}
        onChange={(next) => props.onChange(replacePayer(value, id, next, props.order))}
      >
        <Who name={own?.name ?? ''} absent={props.absent} id={id} />
        <span className="payer-one__caret" aria-hidden="true">
          ▾
        </span>
      </Dropdown>
      <span
        className={
          props.total === null ? 'payer-one__amount payer-one__amount--none' : 'payer-one__amount'
        }
        aria-hidden="true"
      >
        {formatAmount(Math.abs(props.total ?? 0), currency)}
      </span>
      {props.error ? (
        <p id={errorId} className="field__error payer-one__error">
          {props.error}
        </p>
      ) : null}
    </li>
  );
}
