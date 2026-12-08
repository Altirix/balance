import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import type { MemberOption } from '../../features/expenses/members';
import {
  addPayer,
  canShareRest,
  payerIdsOf,
  removePayer,
  replacePayer,
  selectEntry,
  shareRest,
  type PaidBy,
  type PayerEntry,
  type PayersContext,
  type PayersEvaluation,
} from '../../features/expenses/payers-draft';
import { CloseIcon } from '../../components/icons';
import { SegmentedControl } from '../../components/SegmentedControl';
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
}

const ENTRIES: readonly PayerEntry[] = ['exact', 'equal'];

/**
 * "Paid by" as a short list of payer fields, each a member dropdown. The first field is the payer:
 * picking another name there changes who paid. After the payers there is always one empty, greyed
 * dropdown ("Add a person"): picking a member in it adds them as a payer. Each payer has an x once
 * there are two or more; removing down to one is the plain single payer again. A dropdown never
 * offers a member who already pays in another field. With two or more payers the rules of several
 * payers apply as before: exact amounts (the amount sits in the payer's row) or equal parts, the
 * live "paid so far" line from core, and "Share the rest equally". Amounts are positive here; core
 * adds the refund sign. The expense form and the receipt review share it.
 */
export function PaidByField(props: PaidByFieldProps) {
  const { value, evaluation, total, currency, members } = props;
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
    props.onChange(addPayer(value, id, { total, currency }, order));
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
  const money = (n: number) => formatAmount(n, currency);
  const setDraft = (next: PaidBy['payers']) => props.onChange({ ...value, payers: next });
  const showEmpty = ids.length > 0 && candidates.length > 0;

  return (
    <div className="field paid-by" id="expense-payers" ref={root}>
      <span className="field__label" id={labelId}>
        {t.expenses.form.paidBy}
      </span>
      {several ? (
        <>
          <SegmentedControl<PayerEntry>
            name="expense-payers-entry"
            legend={p.entryLabel}
            hideLegend
            options={ENTRIES.map((entry) => ({
              value: entry,
              label: entry === 'exact' ? p.exact : p.equal,
            }))}
            value={draft.entry}
            onChange={(entry) =>
              setDraft(
                selectEntry(draft, entry, { total, currency, groupMemberIds: props.groupMemberIds }),
              )
            }
            testId="expense-payers-entry"
          />
          {draft.entry === 'equal' ? <p className="field__hint">{p.equalNote}</p> : null}
        </>
      ) : null}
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
              {several && m !== null && draft.entry === 'exact' && evaluation !== null ? (
                <div className="payer-row__amount">
                  <MoneyField
                    label={p.amountLabel(m.name)}
                    hideLabel
                    unit={currency}
                    value={draft.amounts[id] ?? ''}
                    onChange={(text) =>
                      setDraft({ ...draft, amounts: { ...draft.amounts, [id]: text } })
                    }
                    error={evaluation.fieldErrors[id] ? p.fieldInvalid : null}
                  />
                </div>
              ) : null}
              {several && m !== null && draft.entry === 'equal' ? (
                <span
                  className="payer-row__share"
                  aria-label={shown === undefined ? undefined : p.shareOf(m.name, money(shown))}
                >
                  {shown === undefined ? '' : money(shown)}
                </span>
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
      {several && evaluation !== null ? <SeveralPayers {...props} evaluation={evaluation} /> : null}
    </div>
  );
}

/** Two or more payers: how they paid, the "paid so far" line, and "Share the rest equally". */
function SeveralPayers(props: PaidByFieldProps & { evaluation: PayersEvaluation }) {
  const { value, evaluation, total, currency } = props;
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
