import { useId, useState, type FormEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { BudgetRecord } from '@balance/core';
import { useModal } from '../../components/useModal';
import { CloseIcon } from '../../components/icons';
import { clearBudget, setBudget } from '../../features/budget';
import {
  amountFieldText,
  currencySymbol,
  formatAmount,
  parseAmountField,
} from '../../features/settlements/money';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import '../../styles/filter-sheet.css';

interface BudgetSheetProps {
  who: Who;
  /** Stored category ID, or null for the group budget. */
  categoryId: string | null;
  /** The category's name; unused for the group budget. */
  name: string;
  currency: string;
  /** The budget now, if one is set. */
  budget: BudgetRecord | null;
  /** This month's spending that counts towards it. */
  spent: number;
  /** Saved or removed: the sheet closes with this notice. */
  onDone: (notice: string) => void;
  onClose: () => void;
}

/** The message of an amount that does not parse. */
function errorOf(reason: string): string {
  const b = t.budget;
  if (reason === 'precision') return b.errorPrecision;
  return reason === 'too-large' ? b.errorTooLarge : b.errorAmount;
}

/** "Shows in By category on Summary: €47.80 of €200 this month. …" */
function showsNote(group: boolean, spent: number, amount: number, currency: string): string {
  const s = t.categories.budgetSheet;
  const used = formatAmount(Math.max(0, spent), currency);
  const budget = formatAmount(amount, currency);
  return group ? s.groupShows(used, budget) : s.shows(used, budget, budget);
}

/** The amount box: the currency symbol, the amount in Maple Mono, "a month" at the end. */
function MonthlyAmount(props: {
  id: string;
  inputRef: Ref<HTMLInputElement>;
  currency: string;
  value: string;
  error: string | null;
  note: string | null;
  onChange: (value: string) => void;
}) {
  const s = t.categories.budgetSheet;
  const invalid = props.error !== null;
  return (
    <>
      <label className="budget-sheet__label" htmlFor={props.id}>
        {s.amount}
      </label>
      <div className="budget-sheet__field" data-invalid={invalid ? 'true' : undefined}>
        <span className="budget-sheet__symbol" aria-hidden="true">
          {currencySymbol(props.currency)}
        </span>
        <input
          id={props.id}
          ref={props.inputRef}
          className="budget-sheet__input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={props.value}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={`${props.id}-note`}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <span className="budget-sheet__unit">{s.perMonth}</span>
      </div>
      <p
        id={`${props.id}-note`}
        className="budget-sheet__note"
        role={invalid ? 'alert' : undefined}
      >
        {props.error ?? props.note}
      </p>
    </>
  );
}

/**
 * The monthly budget of a category or of the whole group, in a bottom sheet (boards
 * CategoryBudget, CategoriesGroupBudget): the amount "a month", what Summary will show, then
 * Remove and Save budget. Budgets are monthly only (user, 13 Dec); the year view uses 12 ×.
 */
export function BudgetSheet(props: BudgetSheetProps) {
  const s = t.categories.budgetSheet;
  const b = t.budget;
  const uid = useId();
  const titleId = `${uid}-title`;
  const [busy, setBusy] = useState(false);
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLInputElement>(props.onClose, busy);
  const [text, setText] = useState(
    props.budget === null ? '' : amountFieldText(props.budget.data.amount, props.currency),
  );
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const group = props.categoryId === null;
  const label = group ? b.groupName : props.name;

  const parsed = parseAmountField(text, props.currency);
  const error = parsed.ok || (!attempted && text === '') ? null : errorOf(parsed.reason);

  async function run(action: () => Promise<void>, notice: string) {
    setBusy(true);
    setFailed(false);
    try {
      await action();
      props.onDone(notice);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!parsed.ok) {
      keepRef.current?.focus();
      return;
    }
    void run(() => setBudget(props.who, props.categoryId, parsed.minor), b.saved(label));
  }

  const budget = props.budget;
  return createPortal(
    <div
      className="filter-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="filter-sheet budget-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="filter-sheet__handle" aria-hidden="true" />
        <div className="filter-sheet__head">
          <h2 id={titleId} className="filter-sheet__title">
            {group ? s.groupTitle : s.title(props.name)}
          </h2>
          <button
            type="button"
            className="filter-sheet__close"
            aria-label={s.close}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <p className="budget-sheet__intro">{group ? s.groupIntro : s.intro(props.name)}</p>
        <form onSubmit={save} noValidate>
          <MonthlyAmount
            id={`${uid}-amount`}
            inputRef={keepRef}
            currency={props.currency}
            value={text}
            error={error}
            note={parsed.ok ? showsNote(group, props.spent, parsed.minor, props.currency) : null}
            onChange={setText}
          />
          {failed ? (
            <p role="alert" className="notice notice--error">
              {b.errorFailed}
            </p>
          ) : null}
          <div className="budget-sheet__actions">
            {budget === null ? null : (
              <button
                type="button"
                className="budget-sheet__remove"
                disabled={busy}
                onClick={() => void run(() => clearBudget(props.who, budget), b.cleared(label))}
              >
                {s.remove}
              </button>
            )}
            <button type="submit" className="budget-sheet__save" disabled={busy}>
              {s.save}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
