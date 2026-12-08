import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import type { MemberOption } from '../../features/expenses/members';
import {
  addPayer,
  payerIdsOf,
  removePayer,
  replacePayer,
  setPayerAmount,
  type PaidBy,
  type PayersEvaluation,
} from '../../features/expenses/payers-draft';
import { amountToInputText } from '../../features/expenses/format';
import { CloseIcon } from '../../components/icons';
import { MoneyField } from './fields';
import { payersProblem } from './messages';
import '../../styles/split.css';

interface PaidByFieldProps {
  value: PaidBy;
  /** The check of the list of payers, or null while there is one payer. */
  evaluation: PayersEvaluation | null;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
  /** Every member who can show as a payer, in order (also a former member on a saved line). */
  members: readonly MemberOption[];
  /** Members who can be added as a payer now. */
  addable: readonly MemberOption[];
  /** ID of the first payer field ("Paid by"), so a form can move focus to it. */
  pickerId: string;
  /** Why the one payer is not valid, or null. */
  error: string | null;
  onChange: (value: PaidBy) => void;
  /** Label of the field. Default "Paid by"; the Refund step names who got the money back. */
  label?: string;
}

/**
 * "Paid by" as a short list of payer fields, each a member dropdown. The first field is the payer:
 * picking another name there changes who paid. After the payers there is always one empty, greyed
 * dropdown ("Add a person"): picking a member in it adds them as a payer. Each payer has an x once
 * there are two or more; removing down to one is the plain single payer again. A dropdown never
 * offers a member who already pays in another field. With two or more payers each row has an
 * amount: the total is shared equally, typing an amount pins that payer to it and the others share
 * what is left, and clearing it unpins it. A progress line from core says what is paid, to go, or
 * too much. Amounts are positive here; core adds the refund sign. The expense form and the receipt
 * review share it.
 */
export function PaidByField(props: PaidByFieldProps) {
  const { value, evaluation, currency, members } = props;
  const p = t.expenses.form.payers;
  const order = members.map((m) => m.id);
  const ids = payerIdsOf(value, order);
  const payers = ids.map((id) => members.find((m) => m.id === id) ?? { id, name: id });
  const candidates = props.addable.filter((m) => !ids.includes(m.id));
  const several = value.payers.several && evaluation !== null && ids.length > 1;
  const labelId = `${props.pickerId}-label`;
  const root = useRef<HTMLDivElement>(null);
  // After a pick or a remove: the member whose field takes focus.
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    if (focus === null) return;
    // The parent may apply the change a render later: wait until the field is there.
    const field = root.current?.querySelector<HTMLElement>(`[data-payer="${focus}"] select`);
    if (field === null || field === undefined) return;
    setFocus(null);
    field.focus();
  });

  const add = (id: string) => {
    if (id === '') return;
    props.onChange(addPayer(value, id, order));
    setFocus(id);
  };
  const swap = (oldId: string, newId: string) => {
    if (newId === '' || newId === oldId) return;
    props.onChange(replacePayer(value, oldId, newId, order));
    setFocus(newId);
  };
  const remove = (id: string) => {
    const next = removePayer(value, id, order);
    props.onChange(next);
    setFocus(payerIdsOf(next, order)[0] ?? null);
  };
  const draft = value.payers;
  // The amount field being typed in shows the text as typed, also while it is empty.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const setDraft = (next: PaidBy['payers']) => props.onChange({ ...value, payers: next });
  const showEmpty = ids.length > 0 && candidates.length > 0;

  return (
    <div className="field paid-by" id="expense-payers" ref={root}>
      <span className="field__label" id={labelId}>
        {props.label ?? t.expenses.form.paidBy}
      </span>
      <ul className="payer-rows">
        {(payers.length > 0 ? payers : [null]).map((m, index) => {
          const id = m?.id ?? '';
          const first = index === 0;
          const options = [
            ...(m !== null && !props.addable.some((a) => a.id === m.id) ? [m] : []),
            ...props.addable.filter((a) => a.id === id || !ids.includes(a.id)),
          ];
          const shown = several && evaluation !== null ? evaluation.amounts[id] : undefined;
          const error = first ? props.error : null;
          return (
            <li key={index} className="payer-row" data-payer={id || undefined}>
              <select
                id={first ? props.pickerId : `${props.pickerId}-${index + 1}`}
                className="input"
                {...(first
                  ? { 'aria-labelledby': labelId }
                  : { 'aria-label': p.payerN(index + 1) })}
                value={id}
                onChange={(e) => (m === null ? add(e.target.value) : swap(id, e.target.value))}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${props.pickerId}-error` : undefined}
              >
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {several && m !== null && evaluation !== null ? (
                <div className="payer-row__amount">
                  <MoneyField
                    label={p.amountLabel(m.name)}
                    hideLabel
                    unit={currency}
                    value={
                      editing?.id === id
                        ? editing.text
                        : id in draft.amounts
                          ? (draft.amounts[id] ?? '')
                          : shown === undefined
                            ? ''
                            : amountToInputText(shown, currency)
                    }
                    onFocus={(input) => {
                      setEditing({ id, text: input.value });
                      input.select();
                    }}
                    onChange={(text) => {
                      setEditing({ id, text });
                      setDraft(setPayerAmount(draft, id, text));
                    }}
                    onBlur={() => setEditing(null)}
                    error={evaluation.fieldErrors[id] ? p.fieldInvalid : null}
                  />
                </div>
              ) : null}
              {several && m !== null ? (
                <button
                  type="button"
                  className="icon-button payer-remove"
                  aria-label={p.remove(m.name)}
                  onClick={() => remove(id)}
                >
                  <CloseIcon className="icon" />
                </button>
              ) : null}
            </li>
          );
        })}
        {showEmpty ? (
          <li className="payer-row">
            <select
              id={`${props.pickerId}-add`}
              className="input paid-by__add"
              aria-label={p.addPayer}
              value=""
              onChange={(e) => add(e.target.value)}
            >
              <option value="">{p.addPerson}</option>
              {candidates.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </li>
        ) : null}
      </ul>
      {props.error ? (
        <p id={`${props.pickerId}-error`} className="field__error">
          {props.error}
        </p>
      ) : null}
      {several && evaluation !== null ? <PaidProgress {...props} evaluation={evaluation} /> : null}
    </div>
  );
}

/** Two or more payers: the progress line, "£60.00 of £60.00 paid". */
function PaidProgress(props: PaidByFieldProps & { evaluation: PayersEvaluation }) {
  const { evaluation, total, currency } = props;
  const p = t.expenses.form.payers;
  const common = t.expenses.common;
  const problem = payersProblem(evaluation, currency, total !== null);
  const balanced = evaluation.valid && problem === null;
  const money = (n: number) => formatAmount(n, currency);

  const statusText = (): string => {
    if (problem !== null && (total === null || evaluation.paid === null)) return problem;
    if (total === null || evaluation.paid === null) return p.needAmount;
    const line = p.progress(money(evaluation.paid), money(Math.abs(total)));
    const { kind, gap } = evaluation.balance;
    if (kind === 'short') return `${line}. ${common.toGo(money(gap))}`;
    if (kind === 'over') return `${line}. ${common.tooMuch(money(gap))}`;
    return balanced || problem === null ? line : `${line}. ${problem}`;
  };

  return (
    <div
      id="expense-payers-status"
      role="status"
      className={`notice totals-bar ${balanced ? 'notice--success totals-bar--ok' : 'notice--error totals-bar--bad'}`}
    >
      <span className="totals-bar__icon" aria-hidden="true">
        {balanced ? '✓' : '!'}
      </span>
      <span>{statusText()}</span>
    </div>
  );
}
