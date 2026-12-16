import { useId, useState, type FormEvent, type Ref } from 'react';
import type { BudgetRecord } from '@balance/core';
import { useModal } from '../../components/useModal';
import { BottomSheet } from '../../components/BottomSheet';
import { clearBudget, setBudget } from '../../features/budget';
import { amountToInputText, currencySymbol, formatAmount } from '../../features/currency/format';
import { readAmount } from '../../features/settlements/model';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import '../../styles/filter-sheet.css';

/** What the sheet changes: a stored budget, or the one a new category will get. */
export interface BudgetTarget {
  /** The monthly amount now, or null for none. */
  amount: number | null;
  save: (amount: number) => Promise<void>;
  /** Null when there is nothing to remove. */
  remove: (() => Promise<void>) | null;
}

/** The stored budget of a category, or of the group when `categoryId` is null. */
export function storedBudget(
  who: Who,
  categoryId: string | null,
  record: BudgetRecord | null,
): BudgetTarget {
  return {
    amount: record === null ? null : record.data.amount,
    save: (amount) => setBudget(who, categoryId, amount),
    remove: record === null ? null : () => clearBudget(who, record),
  };
}

interface BudgetSheetProps {
  /** True for the group budget. */
  group: boolean;
  /** The category's name; unused for the group budget. */
  name: string;
  currency: string;
  target: BudgetTarget;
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
  return reason === 'range' ? b.errorTooLarge : t.common.amountErrorEmpty;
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
        {t.common.amount}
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
    props.target.amount === null ? '' : amountToInputText(props.target.amount, props.currency),
  );
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);
  const group = props.group;
  const label = group ? t.common.wholeGroup : props.name;

  const parsed = readAmount(text, props.currency);
  const error =
    parsed.problem === null || (!attempted && text === '') ? null : errorOf(parsed.problem);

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
    // The sheet is a portal: its submit must not reach a form of the page behind it.
    event.stopPropagation();
    setAttempted(true);
    const amount = parsed.minor;
    if (amount === null) {
      keepRef.current?.focus();
      return;
    }
    void run(() => props.target.save(amount), b.saved(label));
  }

  const remove = props.target.remove;
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={titleId}
      title={group ? t.common.groupBudget : s.title(props.name)}
      closeLabel={t.common.close}
      className="budget-sheet"
      busy={busy}
      onClose={props.onClose}
    >
      <p className="budget-sheet__intro">{group ? s.groupIntro : s.intro(props.name)}</p>
      <form onSubmit={save} noValidate>
        <MonthlyAmount
          id={`${uid}-amount`}
          inputRef={keepRef}
          currency={props.currency}
          value={text}
          error={error}
          note={
            parsed.minor === null
              ? null
              : showsNote(group, props.spent, parsed.minor, props.currency)
          }
          onChange={setText}
        />
        <Notice tone="error" role="alert">
          {failed && t.common.changeNotSaved}
        </Notice>
        <div className="budget-sheet__actions">
          {remove === null ? null : (
            <button
              type="button"
              className="budget-sheet__remove"
              disabled={busy}
              onClick={() => void run(remove, b.cleared(label))}
            >
              {t.common.remove}
            </button>
          )}
          <button type="submit" className="budget-sheet__save" disabled={busy}>
            {s.save}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
