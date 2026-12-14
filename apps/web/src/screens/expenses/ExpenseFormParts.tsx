import { lazy, Suspense, useState } from 'react';
import { refundStatus, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { MAX_TITLE_LENGTH } from '@balance/schema';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { formatAmount } from '../../features/expenses/format';
import { FIELD_IDS, type ExpenseErrors } from './expense-form-model';
import type { SplitFooter } from './split-card-model';

/*
 * Parts of the expense form (`ExpenseForm`) that only show the draft and pass edits up.
 */

const f = t.expenses.form;

const FormDateSheet = lazy(() => import('./FormDateSheet'));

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
 * The date as "6 Dec" in mono (board AddExpense). A tap opens the Date sheet (board
 * AddExpenseDate) instead of the system picker, so later days are greyed and the last date used
 * is one tap away.
 */
export function DateField({
  value,
  error,
  onChange,
  today,
  state,
}: TextFieldProps & { today: string; state: ProjectionState }) {
  const id = FIELD_IDS.date;
  const [open, setOpen] = useState(false);
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {f.date}
      </label>
      <button
        id={id}
        type="button"
        className="date-field"
        data-invalid={error ? true : undefined}
        aria-haspopup="dialog"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onClick={() => setOpen(true)}
      >
        {value === '' ? '' : formatShortDate(value, today)}
      </button>
      {error ? (
        <p id={`${id}-error`} className="field__error">
          {error}
        </p>
      ) : null}
      {open ? (
        <Suspense fallback={null}>
          <FormDateSheet
            value={value}
            today={today}
            state={state}
            onUse={onChange}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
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
  /** Editing a saved expense: "Save changes" (board EditExpense). */
  editing?: boolean;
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
  editing = false,
}: SaveFooterProps) {
  const payersReason = errors.payers;
  // A failed save or fields to fix replace the summary line (boards EditExpenseFixErrors,
  // EditExpenseFailed).
  const problem = failed ? f.saveFailed : attempted && !valid ? f.fixErrors : null;
  return (
    <>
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
        {problem === null ? (
          <p id="save-summary" className="form-actions__summary">
            {footer.text}
          </p>
        ) : (
          <p id="save-summary" role="alert" className="form-actions__problem">
            {problem}
          </p>
        )}
        <button
          type="submit"
          className="button button--block"
          disabled={busy || payersReason !== null || footer.blocked}
          aria-describedby={payersReason ? 'save-blocked' : 'save-summary'}
        >
          {busy ? f.saving : failed ? f.tryAgain : editing ? f.saveChanges : f.save}
        </button>
      </div>
    </>
  );
}

/**
 * What linked refunds gave back, at the top of Edit expense (board EditExpenseRefunded): the
 * amount cannot go below it (I29).
 */
export function RefundedNote(props: {
  state: ProjectionState;
  expense: ExpenseRecord;
  today: string;
}) {
  const status = refundStatus(props.state, props.expense.id);
  if (status === null || status.refunded <= 0) return null;
  const last = status.refunds.at(-1)?.data.expense_date ?? props.expense.data.expense_date;
  return (
    <p role="status" className="form-note form-note--warning">
      {t.refunds.formRefunded(
        formatAmount(status.refunded, props.expense.data.currency),
        status.refunds.length,
        formatShortDate(last, props.today),
      )}
    </p>
  );
}
