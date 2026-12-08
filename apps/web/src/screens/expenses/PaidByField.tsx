import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  addPayer,
  canShareRest,
  payerIdsOf,
  removePayer,
  selectEntry,
  shareRest,
  type PaidBy,
  type PayerEntry,
  type PayersContext,
  type PayersEvaluation,
} from '../../features/expenses/payers-draft';
import { CloseIcon } from '../../components/icons';
import { Avatar, MoneyField } from './fields';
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
  /** ID of the picker, so a form can move focus to it. */
  pickerId: string;
  /** Why the one payer is not valid, or null. */
  error: string | null;
  onChange: (value: PaidBy) => void;
}

const ENTRIES: readonly PayerEntry[] = ['exact', 'equal'];

/**
 * "Paid by" as a list of people: each payer is a row with an x to remove them, and the picker
 * under them ("Add a person") adds one at once. The only payer has no x. With two or more payers
 * the rules of several payers apply as before: exact amounts or equal parts, the live "paid so
 * far" line from core, and "Share the rest equally". Amounts are positive here; core adds the
 * refund sign. The expense form and the receipt review share it.
 */
export function PaidByField(props: PaidByFieldProps) {
  const { value, evaluation, total, currency, members } = props;
  const p = t.expenses.form.payers;
  const order = members.map((m) => m.id);
  const ids = payerIdsOf(value, order);
  const payers = ids.map((id) => members.find((m) => m.id === id) ?? { id, name: id });
  const candidates = props.addable.filter((m) => !ids.includes(m.id));
  const several = value.payers.several && evaluation !== null;
  const labelId = `${props.pickerId}-label`;
  const root = useRef<HTMLDivElement>(null);
  // After an add or a remove: the member whose row takes focus, or the picker.
  const [focus, setFocus] = useState<{ to: 'picker' } | { to: 'row'; id: string } | null>(null);

  useEffect(() => {
    if (focus === null) return;
    setFocus(null);
    const picker = document.getElementById(props.pickerId);
    if (focus.to === 'picker' && picker !== null) {
      picker.focus();
      return;
    }
    const row =
      focus.to === 'row'
        ? root.current?.querySelector<HTMLElement>(`[data-payer="${focus.id}"] input, [data-payer="${focus.id}"] button`)
        : null;
    (row ?? picker)?.focus();
  }, [focus, props.pickerId]);

  const add = (id: string) => {
    if (id === '') return;
    props.onChange(addPayer(value, id, { total, currency }, order));
    // The picker stays for the next person; with nobody left, the new row takes focus.
    setFocus(candidates.length > 1 ? { to: 'picker' } : { to: 'row', id });
  };
  const remove = (id: string) => {
    props.onChange(removePayer(value, id, order));
    setFocus({ to: 'picker' });
  };

  return (
    <div className="field paid-by" id="expense-payers" ref={root}>
      <span className="field__label" id={labelId}>
        {t.expenses.form.paidBy}
      </span>
      {several && evaluation !== null ? (
        <SeveralPayers {...props} evaluation={evaluation} payers={payers} onRemove={remove} />
      ) : (
        <ul className="payer-chips" aria-labelledby={labelId}>
          {payers.map((m) => (
            <li key={m.id} className="payer-chip" data-payer={m.id}>
              <Avatar letter={initialOf(m.name)} />
              <span className="payer-chip__name">{m.name}</span>
            </li>
          ))}
        </ul>
      )}
      {candidates.length > 0 ? (
        <select
          id={props.pickerId}
          className="input paid-by__add"
          aria-labelledby={labelId}
          value=""
          onChange={(e) => add(e.target.value)}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={props.error ? `${props.pickerId}-error` : undefined}
        >
          <option value="">{p.addPerson}</option>
          {candidates.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      ) : null}
      {props.error ? (
        <p id={`${props.pickerId}-error`} className="field__error">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Two or more payers: how they paid, a row for each (amount or equal part, and an x). */
function SeveralPayers(
  props: PaidByFieldProps & {
    evaluation: PayersEvaluation;
    payers: readonly MemberOption[];
    onRemove: (id: string) => void;
  },
) {
  const { value, evaluation, total, currency, payers } = props;
  const draft = value.payers;
  const p = t.expenses.form.payers;
  const ctx: PayersContext = { total, currency, groupMemberIds: props.groupMemberIds };
  const problem = payersProblem(evaluation, currency, total !== null);
  const balanced = evaluation.valid && problem === null;
  const money = (n: number) => formatAmount(n, currency);
  const setDraft = (payers: PaidBy['payers']) => props.onChange({ ...value, payers });

  const statusText = (): string => {
    if (problem !== null && (total === null || evaluation.paid === null)) return problem;
    if (total === null || evaluation.paid === null) return p.needAmount;
    const soFar = p.paidSoFar(money(evaluation.paid), money(Math.abs(total)));
    const { kind, gap } = evaluation.balance;
    if (kind === 'short') return `${soFar}. ${p.leftToAssign(money(gap))}`;
    if (kind === 'over') return `${soFar}. ${p.tooMuch(money(gap))}`;
    return balanced ? `${soFar}. ${p.allAssigned}` : soFar;
  };

  return (
    <div className="payers">
      <div className="chip-row" role="radiogroup" aria-label={p.entryLabel}>
        {ENTRIES.map((entry) => (
          <label key={entry} className="chip chip--choice">
            <input
              id={`expense-payers-${entry}`}
              type="radio"
              className="chip__input"
              name="expense-payers-entry"
              value={entry}
              checked={draft.entry === entry}
              onChange={() => setDraft(selectEntry(draft, entry, ctx))}
            />
            <span className="chip__label">{entry === 'exact' ? p.exact : p.equal}</span>
          </label>
        ))}
      </div>
      {draft.entry === 'equal' ? <p className="field__hint">{p.equalNote}</p> : null}

      <ul className="split-rows" aria-label={p.list}>
        {payers.map((m) => {
          const shown = evaluation.amounts[m.id];
          return (
            <li key={m.id} className="split-row split-row--payer" data-payer={m.id}>
              <span className="split-row__who split-row__who--static">
                <Avatar letter={initialOf(m.name)} />
                <span className="split-row__name" title={m.name}>
                  {m.name}
                </span>
              </span>
              {draft.entry === 'equal' ? (
                <span
                  className="split-row__share"
                  aria-label={shown === undefined ? undefined : p.shareOf(m.name, money(shown))}
                >
                  {shown === undefined ? '' : money(shown)}
                </span>
              ) : (
                <div className="split-row__input">
                  <MoneyField
                    label={p.amountLabel(m.name)}
                    hideLabel
                    unit={currency}
                    value={draft.amounts[m.id] ?? ''}
                    onChange={(text) => setDraft({ ...draft, amounts: { ...draft.amounts, [m.id]: text } })}
                    error={evaluation.fieldErrors[m.id] ? p.fieldInvalid : null}
                  />
                </div>
              )}
              {payers.length > 1 ? (
                <button
                  type="button"
                  className="icon-button payer-remove"
                  aria-label={p.remove(m.name)}
                  onClick={() => props.onRemove(m.id)}
                >
                  <CloseIcon className="icon" />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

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

      {canShareRest(draft, evaluation) ? (
        <>
          <button
            type="button"
            className="button button--secondary"
            aria-describedby="expense-payers-rest-hint"
            onClick={() => setDraft(shareRest(draft, ctx))}
          >
            {p.shareRest}
          </button>
          <p id="expense-payers-rest-hint" className="field__hint">
            {p.shareRestHint}
          </p>
        </>
      ) : null}
    </div>
  );
}
