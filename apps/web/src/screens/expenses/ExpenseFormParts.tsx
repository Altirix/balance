import type { ProjectionState } from '@balance/core';
import { MAX_TITLE_LENGTH, MAX_YEAR, MIN_YEAR } from '@balance/schema';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseEvaluation } from '../../features/expenses/expense-draft';
import { initialOf, memberName } from '../../features/expenses/members';
import type { SplitMethod } from '@balance/schema';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { Avatar, Notice } from './fields';
import { FIELD_IDS, type ExpenseErrors } from './expense-form-model';
import type { SplitFooter } from './split-card-model';

/*
 * Parts of the expense form (`ExpenseForm`) that only show the draft and pass edits up.
 */

const f = t.expenses.form;

/** Opens the system date picker where the browser can (a tap anywhere on the field). */
function openPicker(input: HTMLInputElement): void {
  try {
    input.showPicker();
  } catch {
    // Not allowed here (no user gesture, or an old browser): the field still takes typing.
  }
}

/** First and last date the date field accepts (same range as the schema). */
const MIN_DATE = `${MIN_YEAR}-01-01`;
const MAX_DATE = `${MAX_YEAR}-12-31`;

interface TextFieldProps {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}

export function TitleField({ value, error, onChange }: TextFieldProps) {
  const id = FIELD_IDS.title;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {f.description}
      </label>
      <input
        id={id}
        className="input"
        value={value}
        maxLength={MAX_TITLE_LENGTH}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        placeholder={f.descriptionHint}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The date as "6 Dec" in mono (board AddExpense). The native date input lies over the text,
 * transparent, so the system picker, the keyboard and screen readers all work on the real field.
 */
export function DateField({ value, error, onChange, today }: TextFieldProps & { today: string }) {
  const id = FIELD_IDS.date;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {f.date}
      </label>
      <div className="date-field" data-invalid={error ? true : undefined}>
        <span className="date-field__text" aria-hidden="true">
          {value === '' ? '' : formatShortDate(value, today)}
        </span>
        <input
          id={id}
          className="date-field__input"
          type="date"
          min={MIN_DATE}
          max={MAX_DATE}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onClick={(e) => openPicker(e.currentTarget)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </div>
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface SplitCardProps {
  state: ProjectionState;
  method: SplitMethod;
  shares: ExpenseEvaluation['split']['shares'];
  /** True while there is no amount: the shares wait for one. */
  needsAmount: boolean;
  currency: string;
  note: string;
  error: string | null;
  onEdit: () => void;
}

/** How the expense is split, with an Edit button for the split editor. */
export function SplitCard({
  state,
  method,
  shares,
  needsAmount,
  currency,
  note,
  error,
  onEdit,
}: SplitCardProps) {
  return (
    <section className="card" aria-labelledby="split-card-title">
      <div className="card__head">
        <h2 id="split-card-title" className="card__title">
          {f.splitSummary(t.expenses.methods[method])}
        </h2>
        <button
          id={FIELD_IDS.split}
          type="button"
          className="button button--secondary"
          aria-label={f.splitEditLabel}
          aria-describedby={error ? 'split-card-error' : undefined}
          onClick={onEdit}
        >
          {f.splitEdit}
        </button>
      </div>
      <p className="field__hint">{note}</p>
      {shares !== null ? (
        <ul className="card__rows" aria-label={f.sharesLabel}>
          {shares
            .filter((s) => s.amount !== 0)
            .map((s) => (
              <li key={s.member_id} className="card__row">
                <span className="card__who">
                  <Avatar letter={initialOf(memberName(state, s.member_id))} />
                  {memberName(state, s.member_id)}
                </span>
                <span>{formatAmount(s.amount, currency)}</span>
              </li>
            ))}
        </ul>
      ) : needsAmount ? (
        <p className="field__hint">{t.expenses.split.amountNote}</p>
      ) : null}
      {error ? (
        <p id="split-card-error" className="field__error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

interface SaveFooterProps {
  attempted: boolean;
  valid: boolean;
  failed: boolean;
  rateBlocked: boolean;
  busy: boolean;
  errors: ExpenseErrors;
  /** The line above Save; `blocked` holds Save back (Exact amounts that do not add up). */
  footer: SplitFooter;
}

/** Why the save stopped, the summary line and Save. */
export function SaveFooter({
  attempted,
  valid,
  failed,
  rateBlocked,
  busy,
  errors,
  footer,
}: SaveFooterProps) {
  const payersReason = errors.payers;
  return (
    <>
      {attempted && !valid ? (
        <Notice tone="error" role="alert">
          {f.fixErrors}
        </Notice>
      ) : null}
      {failed ? (
        <Notice tone="error" role="alert">
          {f.saveFailed}
        </Notice>
      ) : null}

      {attempted && rateBlocked && valid ? (
        <p role="alert" className="field__error">
          {t.currency.rate.saveBlocked}
        </p>
      ) : null}
      {payersReason ? (
        <p id="save-blocked" className="field__error">
          {f.payers.saveBlocked(payersReason)}
        </p>
      ) : null}
      <div className="form-actions">
        <p id="save-summary" className="form-actions__summary">
          {footer.text}
        </p>
        <button
          type="submit"
          className="button button--block"
          disabled={busy || payersReason !== null || footer.blocked}
          aria-describedby={payersReason ? 'save-blocked' : 'save-summary'}
        >
          {busy ? f.saving : f.save}
        </button>
      </div>
    </>
  );
}
