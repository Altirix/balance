import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../../components/icons';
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
  /** Payers not in the group on the date: the day they left, or null (item 9). */
  absent: ReadonlyMap<string, string | null>;
  /** Avatar tones, for the "Add a payer" sheet. */
  tones: ReadonlyMap<string, number>;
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
      {several ? <PaidProblem {...props} evaluation={evaluation} /> : null}
      <AddPayers
        candidates={candidates}
        everyone={members.length}
        tones={props.tones}
        onAdd={add}
      />
    </section>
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
  const errorId = `payer-${id}-error`;
  return (
    <li className="split-line payer-row">
      <Who name={props.name} absent={props.absent} id={id} />
      {evaluation !== null ? (
        <label className="split-line__money">
          <span aria-hidden="true">{currencySymbol(currency)}</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={p.amountLabel(props.name)}
            aria-invalid={bad ? true : undefined}
            aria-describedby={bad ? errorId : undefined}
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
      {bad ? (
        <p id={errorId} className="field__error payer-row__error">
          {p.fieldInvalid}
        </p>
      ) : null}
    </li>
  );
}

// "All N members…" opens the sheet, which loads when first opened.
const AddToSplitSheet = lazy(() =>
  import('./AddToSplitSheet').then((m) => ({ default: m.AddToSplitSheet })),
);

/** Chips shown under "Add a payer:" before "All N members…" takes over (as in the split). */
const PAYER_CHIPS = 3;

/** "Add a payer:" with a chip per member who does not pay yet; past three, "All N members…". */
function AddPayers(props: {
  candidates: readonly MemberOption[];
  everyone: number;
  tones: ReadonlyMap<string, number>;
  onAdd: (ids: readonly string[]) => void;
}) {
  const p = t.expenses.form.payers;
  const [sheet, setSheet] = useState(false);
  const allRef = useRef<HTMLButtonElement>(null);
  const many = props.candidates.length > PAYER_CHIPS;
  if (props.candidates.length === 0) return null;
  return (
    <div className="split-card__adding" role="group" aria-label={p.addPayer}>
      <span className="split-card__adding-label" aria-hidden="true">
        {p.addPayerLabel}
      </span>
      {props.candidates.slice(0, PAYER_CHIPS).map((m) => (
        <button
          key={m.id}
          type="button"
          className="cat-chip"
          aria-label={p.addAsPayer(m.name)}
          onClick={() => props.onAdd([m.id])}
        >
          {t.sheets.split.addOne(m.name)}
        </button>
      ))}
      {many ? (
        <button
          ref={allRef}
          type="button"
          className="cat-chip cat-chip--more"
          aria-haspopup="dialog"
          onClick={() => setSheet(true)}
        >
          {t.sheets.split.allMembers(props.everyone)}
        </button>
      ) : null}
      {sheet
        ? createPortal(
            <Suspense fallback={null}>
              <AddToSplitSheet
                members={props.candidates}
                counts={NO_COUNTS}
                tones={props.tones}
                texts={{ title: p.sheetTitle, lead: p.sheetLead, everyone: null, foot: null }}
                returnRef={allRef}
                onClose={() => setSheet(false)}
                onAdd={(ids) => {
                  setSheet(false);
                  props.onAdd(ids);
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}

const NO_COUNTS: ReadonlyMap<string, number> = new Map();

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
  // A bad amount shows under its own row (item 11).
  const rowErrors = Object.keys(evaluation.fieldErrors).length > 0;
  const problem = rowErrors ? null : payersProblem(evaluation, currency, total !== null);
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
      <Who name={own?.name ?? ''} absent={props.absent} id={id} />
      <span
        className={
          props.total === null ? 'payer-one__amount payer-one__amount--none' : 'payer-one__amount'
        }
        aria-hidden="true"
      >
        {formatAmount(Math.abs(props.total ?? 0), currency)}
      </span>
      <span className="payer-one__caret" aria-hidden="true">
        ▾
      </span>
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
