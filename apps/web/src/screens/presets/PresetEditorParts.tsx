import { MAX_PRESET_NAME_LENGTH } from '@balance/schema';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  toggleIncluded,
  type evaluateSplit,
  type SplitDraft,
} from '../../features/expenses/split-draft';
import type { presetNameProblem } from '../../features/presets';
import { t } from '../../i18n';
import { Avatar, MoneyField } from '../expenses/fields';
import { filterMembers, needsMemberTools } from '../expenses/MemberTools';
import { splitProgress } from '../expenses/messages';

export type PresetMethod = 'percent' | 'weight';
type Evaluation = ReturnType<typeof evaluateSplit>;

/** The name error; an empty name shows none until a save attempt. */
export function presetNameError(
  problem: ReturnType<typeof presetNameProblem>,
  attempted: boolean,
  name: string,
): string | null {
  const f = t.presets.form;
  if (problem === null || (!attempted && name === '')) return null;
  if (problem === 'duplicate') return f.errorDuplicate;
  return problem === 'chars' ? f.errorChars : f.errorName(MAX_PRESET_NAME_LENGTH);
}

/** The status line: what is short or over, the split problem, or that the split adds up. */
export function presetStatusText(
  evaluation: Evaluation,
  splitMessage: string | null,
  splitOk: boolean,
  method: PresetMethod,
  currency: string,
): string {
  const kind = evaluation.balance.kind;
  const progress =
    kind === 'short' || kind === 'over' ? splitProgress(evaluation.balance, null, currency) : null;
  if (progress !== null) return progress;
  if (splitMessage !== null) return splitMessage;
  if (!splitOk) return t.presets.form.errorSplit;
  if (method !== 'percent') return t.expenses.split.balancedWeight;
  return splitProgress(evaluation.balance, null, currency) ?? t.expenses.split.balancedPercent;
}

interface NameFieldProps {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}

export function NameField({ value, onChange, error }: NameFieldProps) {
  const f = t.presets.form;
  return (
    <div className="field">
      <label className="field__label" htmlFor="preset-name">
        {f.name}
      </label>
      <input
        id="preset-name"
        className="input"
        value={value}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`preset-name-hint${error ? ' preset-name-error' : ''}`}
      />
      <p id="preset-name-hint" className="field__hint">
        {f.nameHint}
      </p>
      {error ? (
        <p id="preset-name-error" className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface ShareRowsProps {
  members: MemberOption[];
  query: string;
  order: string[];
  split: SplitDraft;
  onSplit: (split: SplitDraft) => void;
  method: PresetMethod;
  evaluation: Evaluation;
}

/** One row per member: include them, and their percent or number of shares. */
export function ShareRows({
  members,
  query,
  order,
  split,
  onSplit,
  method,
  evaluation,
}: ShareRowsProps) {
  const f = t.presets.form;
  const shown = needsMemberTools(members.length) ? filterMembers(members, query) : members;
  const percent = method === 'percent';
  return (
    <ul className="split-rows" aria-label={f.membersList}>
      {shown.map((m) => {
        const included = split.included.includes(m.id);
        const invalid = evaluation.fieldErrors[m.id] !== undefined;
        return (
          <li key={m.id} className="split-row">
            <label className="split-row__who">
              <input
                type="checkbox"
                className="split-row__check"
                checked={included}
                aria-label={f.include(m.name)}
                onChange={() => onSplit(toggleIncluded(split, m.id, order))}
              />
              <Avatar letter={initialOf(m.name)} />
              <span className="split-row__name">{m.name}</span>
            </label>
            {included ? (
              <div className="split-row__input">
                <MoneyField
                  label={percent ? f.percentLabel(m.name) : f.weightLabel(m.name)}
                  hideLabel
                  unit={percent ? f.unitPercent : ''}
                  value={split[method][m.id] ?? ''}
                  onChange={(value) =>
                    onSplit({ ...split, [method]: { ...split[method], [m.id]: value } })
                  }
                  error={invalidText(invalid, percent)}
                />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function invalidText(invalid: boolean, percent: boolean): string | null {
  const f = t.presets.form;
  if (!invalid) return null;
  return percent ? f.fieldInvalidPercent : f.fieldInvalidWeight;
}

/** The totals bar: green with a tick when the split is fine, red with "!" otherwise. */
export function SplitStatus({ ok, text }: { ok: boolean; text: string }) {
  return (
    <div
      id="preset-status"
      tabIndex={-1}
      role="status"
      aria-label={t.expenses.split.totalCheck}
      className={`notice totals-bar ${ok ? 'notice--success totals-bar--ok' : 'notice--error totals-bar--bad'}`}
    >
      <span className="totals-bar__icon" aria-hidden="true">
        {ok ? '✓' : '!'}
      </span>
      <span>{text}</span>
    </div>
  );
}
