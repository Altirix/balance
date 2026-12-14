import { useState, type FormEvent } from 'react';
import { budgetReport, type BudgetLine, type ProjectionState, type Summary } from '@balance/core';
import { budgetLineName, clearBudget, setBudget } from '../../features/budget';
import { allCategoryOptions } from '../../features/categories/view';
import { categoryDisplay } from '../../features/expenses/view';
import { amountFieldText, formatAmount, parseAmountField } from '../../features/settlements/money';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { formatWholePercent } from '../../features/summary/view';
import { AmountField } from '../balances/AmountField';
import { CategoryGlyph } from '../../components/CategoryTile';
import { categoryVisual } from '../../features/categories/visual';

/** Bar geometry in SVG user units: the width is 100, so a length is a percent. */
const BAR_WIDTH = 100;
const BAR_HEIGHT = 8;
const PERCENT_HUNDREDTHS = 100;

/** Value of the scope select for the group budget. Category IDs are UUIDs, so they never match. */
const GROUP_SCOPE = 'group';

interface BudgetSectionProps {
  state: ProjectionState;
  who: Who;
  currency: string;
  /** Summary of the chosen range, or null when the range is not one whole month. */
  month: Summary | null;
}

type Editing = { scope: string; fixed: boolean } | null;

/** One budget line: a bar, the numbers in words, and the over-budget state in words. */
function BudgetBar({ line, currency }: { line: BudgetLine; currency: string }) {
  const b = t.budget;
  const spent = formatAmount(Math.max(0, line.spent), currency);
  const amount = formatAmount(line.amount, currency);
  const length = Math.min(BAR_WIDTH, line.percent / PERCENT_HUNDREDTHS);
  return (
    <>
      <svg
        className="budget-bar"
        viewBox={`0 0 ${BAR_WIDTH} ${BAR_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={b.barLabel(budgetLineName(line), spent, amount)}
      >
        <rect className="budget-bar__track" width={BAR_WIDTH} height={BAR_HEIGHT} rx={2} />
        <rect
          className={line.over ? 'budget-bar__fill budget-bar__fill--over' : 'budget-bar__fill'}
          width={length}
          height={BAR_HEIGHT}
          rx={2}
        />
      </svg>
      <p className="budget-line__numbers">{b.line(spent, amount)}</p>
      <p
        className={line.over ? 'budget-line__state budget-line__state--over' : 'budget-line__state'}
      >
        {line.over
          ? b.over(formatAmount(-line.remaining, currency))
          : line.remaining === 0
            ? b.exact
            : b.left(formatAmount(line.remaining, currency))}
        {'. '}
        {b.usedPercent(formatWholePercent(line.percent))}
      </p>
    </>
  );
}

/**
 * Monthly budget of the Summaries screen (F15-A4): spend of the chosen month against the group
 * budget and the category budgets, and a form to set, change, or remove one. Budgets are events,
 * so they work offline. All numbers are integer minor units of the group currency.
 */
export function BudgetSection({ state, who, currency, month }: BudgetSectionProps) {
  const b = t.budget;
  const empty = { total: 0, byCategory: [] };
  const report = budgetReport(state, month ?? empty);
  const lines = [...(report.group === null ? [] : [report.group]), ...report.categories];
  // Closed while budgets exist, so the charts stay near the top. Open when there is none to set.
  const [expanded, setExpanded] = useState(lines.length === 0);
  const overCount = month === null ? 0 : lines.filter((l) => l.over).length;
  const [editing, setEditing] = useState<Editing>(null);
  const [amountText, setAmountText] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const parsed = parseAmountField(amountText, currency);
  const amountError =
    parsed.ok || (!attempted && amountText === '')
      ? null
      : parsed.reason === 'precision'
        ? b.errorPrecision
        : parsed.reason === 'too-large'
          ? b.errorTooLarge
          : b.errorAmount;
  const options = allCategoryOptions(state, editing?.scope ?? null);

  function open(scope: string, fixed: boolean) {
    const line = lines.find((l) => (l.categoryId ?? GROUP_SCOPE) === scope);
    setEditing({ scope, fixed });
    setAmountText(line === undefined ? '' : amountFieldText(line.amount, currency));
    setAttempted(false);
    setNotice(null);
    setFailed(false);
  }

  function scopeName(scope: string): string {
    if (scope === GROUP_SCOPE) return b.groupName;
    return scope === GROUP_SCOPE ? b.groupName : categoryDisplay(state, scope).label;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (editing === null) return;
    if (!parsed.ok) {
      document.getElementById('budget-amount')?.focus();
      return;
    }
    setFailed(false);
    try {
      const categoryId = editing.scope === GROUP_SCOPE ? null : editing.scope;
      await setBudget(who, categoryId, parsed.minor);
      setNotice(b.saved(scopeName(editing.scope)));
      setEditing(null);
    } catch {
      setFailed(true);
    }
  }

  async function remove(line: BudgetLine) {
    const record = state.budgets[line.budgetId];
    if (record === undefined) return;
    setFailed(false);
    try {
      await clearBudget(who, record);
      setNotice(b.cleared(budgetLineName(line)));
      if (editing !== null) setEditing(null);
    } catch {
      setFailed(true);
    }
  }

  return (
    <details
      className="summary__section summary-details budget"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>
        <h2 id="summary-budget" className="budget__heading">
          {b.summaryLine(lines.length, overCount)}
        </h2>
      </summary>
      <p className="summary__meta">{b.intro}</p>
      {notice !== null ? (
        <p role="status" className="notice">
          {notice}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {b.errorFailed}
        </p>
      ) : null}
      {lines.length === 0 ? <p className="field__hint">{b.none}</p> : null}
      {lines.length > 0 && month === null ? <p className="field__hint">{b.needMonth}</p> : null}
      {lines.length > 0 ? (
        <ul className="budget-list">
          {lines.map((line) => (
            <li key={line.budgetId} className="budget-line">
              <p className="budget-line__name">
                {line.categoryId !== null ? (
                  <span aria-hidden="true">
                    <CategoryGlyph visual={categoryVisual(state, line.categoryId)} />{' '}
                  </span>
                ) : null}
                {budgetLineName(line)}
                {month === null ? `: ${formatAmount(line.amount, currency)}` : null}
              </p>
              {month !== null ? <BudgetBar line={line} currency={currency} /> : null}
              <div className="button-row">
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label={b.edit(budgetLineName(line))}
                  onClick={() => open(line.categoryId ?? GROUP_SCOPE, true)}
                >
                  {b.editShort}
                </button>
                <button
                  type="button"
                  className="button button--secondary"
                  aria-label={b.clear(budgetLineName(line))}
                  onClick={() => void remove(line)}
                >
                  {b.clearShort}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {editing === null ? (
        <button type="button" className="button" onClick={() => open(GROUP_SCOPE, false)}>
          {b.set}
        </button>
      ) : (
        <form className="stack card" onSubmit={(e) => void save(e)} noValidate>
          <h3 className="budget__form-title">{b.formHeading}</h3>
          <div className="field">
            <label className="field__label" htmlFor="budget-scope">
              {b.scope}
            </label>
            <select
              id="budget-scope"
              className="input"
              value={editing.scope}
              disabled={editing.fixed}
              onChange={(e) => open(e.target.value, false)}
            >
              <option value={GROUP_SCOPE}>{b.groupName}</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {categoryDisplay(state, o.id).label}
                </option>
              ))}
            </select>
          </div>
          <AmountField
            id="budget-amount"
            label={b.amount}
            value={amountText}
            currency={currency}
            onChange={setAmountText}
            error={amountError}
            hint={b.amountHint(currency)}
          />
          <div className="button-row">
            <button type="submit" className="button">
              {b.save}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setEditing(null)}
            >
              {b.cancel}
            </button>
          </div>
        </form>
      )}
    </details>
  );
}
