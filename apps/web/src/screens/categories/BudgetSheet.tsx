import { useId, useState, type Ref } from 'react';
import { useModal } from '../../components/useModal';
import { BottomSheet } from '../../components/BottomSheet';
import type { BudgetTarget } from '../../features/budget';
import { amountToInputText, currencySymbol, formatAmount } from '../../features/currency/format';
import { readAmount } from '../../features/settlements/model';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { notSaved, useSubmit } from '../../features/layout/submit';
import '../../styles/filter-sheet.css';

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
      <div className="budget-sheet__field typed-line" data-invalid={invalid ? 'true' : undefined}>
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
  const amountId = `${uid}-amount`;
  const saving = useSubmit(notSaved, () => {
    const amount = parsed.minor;
    if (amount === null) return amountId;
    return async () => {
      await props.target.save(amount);
      props.onDone(b.saved(label));
    };
  });
  const { busy } = saving;
  const { rootRef, keepRef, onKeyDown } = useModal<HTMLInputElement>(props.onClose, busy);
  const [text, setText] = useState(
    props.target.amount === null ? '' : amountToInputText(props.target.amount, props.currency),
  );
  const group = props.group;
  const label = group ? t.common.wholeGroup : props.name;

  const parsed = readAmount(text, props.currency);
  const error =
    parsed.problem === null || (!saving.attempted && text === '') ? null : errorOf(parsed.problem);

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
      {group ? <p className="budget-sheet__intro">{s.groupIntro}</p> : null}
      <form onSubmit={saving.onSubmit} noValidate>
        <MonthlyAmount
          id={amountId}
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
          {saving.problem && t.common.changeNotSaved}
        </Notice>
        <div className="budget-sheet__actions">
          {remove === null ? null : (
            <button
              type="button"
              className="budget-sheet__remove"
              disabled={busy}
              onClick={() =>
                saving.run(async () => {
                  await remove();
                  props.onDone(b.cleared(label));
                })
              }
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
