import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  canShareRest,
  selectEntry,
  shareRest,
  togglePayer,
  type PayerEntry,
  type PayersContext,
  type PayersDraft,
  type PayersEvaluation,
} from '../../features/expenses/payers-draft';
import { Avatar, MoneyField } from './fields';
import { payersProblem } from './messages';

interface PayersFieldProps {
  draft: PayersDraft;
  evaluation: PayersEvaluation;
  /** Signed total of the expense, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
  /** Members who can be payers, in order. */
  members: MemberOption[];
  onChange: (draft: PayersDraft) => void;
}

const ENTRIES: readonly PayerEntry[] = ['exact', 'equal'];

/**
 * "Several people paid": an entry mode, a row for each member, a live "paid so far" line from
 * core, and "Share the rest equally". Amounts are positive here. The refund sign is added by core.
 */
export function PayersField(props: PayersFieldProps) {
  const { draft, evaluation, total, currency, members } = props;
  const p = t.expenses.form.payers;
  const ctx: PayersContext = { total, currency, groupMemberIds: props.groupMemberIds };
  const order = members.map((m) => m.id);
  const problem = payersProblem(evaluation, currency, total !== null);
  const balanced = evaluation.valid && problem === null;
  const money = (n: number) => formatAmount(n, currency);
  const fieldText = p.fieldInvalid;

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
    <fieldset className="fieldset payers" id="expense-payers">
      <legend className="fieldset__legend">{p.legend}</legend>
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
              onChange={() => props.onChange(selectEntry(draft, entry, ctx))}
            />
            <span className="chip__label">{entry === 'exact' ? p.exact : p.equal}</span>
          </label>
        ))}
      </div>
      {draft.entry === 'equal' ? <p className="field__hint">{p.equalNote}</p> : null}

      <ul className="split-rows" aria-label={p.list}>
        {members.map((m) => {
          const shown = evaluation.amounts[m.id];
          return (
            <li key={m.id} className="split-row split-row--payer">
              {draft.entry === 'equal' ? (
                <>
                  <label className="split-row__who">
                    <input
                      type="checkbox"
                      className="split-row__check"
                      checked={draft.included.includes(m.id)}
                      aria-label={p.include(m.name)}
                      onChange={() => props.onChange(togglePayer(draft, m.id, order))}
                    />
                    <Avatar letter={initialOf(m.name)} />
                    <span className="split-row__name">{m.name}</span>
                  </label>
                  <span
                    className="split-row__share"
                    aria-label={shown === undefined ? undefined : p.shareOf(m.name, money(shown))}
                  >
                    {shown === undefined ? '' : money(shown)}
                  </span>
                </>
              ) : (
                <>
                  <span className="split-row__who split-row__who--static">
                    <Avatar letter={initialOf(m.name)} />
                    <span className="split-row__name">{m.name}</span>
                  </span>
                  <div className="split-row__input">
                    <MoneyField
                      label={p.amountLabel(m.name)}
                      hideLabel
                      unit={currency}
                      value={draft.amounts[m.id] ?? ''}
                      onChange={(value) =>
                        props.onChange({ ...draft, amounts: { ...draft.amounts, [m.id]: value } })
                      }
                      error={evaluation.fieldErrors[m.id] ? fieldText : null}
                    />
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <div
        id="expense-payers-status"
        role="status"
        className={`totals-bar${balanced ? ' totals-bar--ok' : ' totals-bar--bad'}`}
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
            onClick={() => props.onChange(shareRest(draft, ctx))}
          >
            {p.shareRest}
          </button>
          <p id="expense-payers-rest-hint" className="field__hint">
            {p.shareRestHint}
          </p>
        </>
      ) : null}
    </fieldset>
  );
}
