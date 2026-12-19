import { refundStatus, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import { formatShortDate } from '../../group/format';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseErrors } from './expense-form-model';
import type { SplitFooter } from '../../components/form/split-card-model';
import { FieldError } from '../../components/Notice';

/*
 * Parts of the expense form (`ExpenseForm`) that only show the draft and pass edits up.
 */

const f = t.expenses.form;

/** Why a save failed: the device is full (and could not send it), or anything else. */
export type SaveFailure = 'storageFull' | 'error';

interface SaveFooterProps {
  attempted: boolean;
  valid: boolean;
  failed: SaveFailure | null;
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
  const problem =
    failed === 'storageFull'
      ? f.saveFailedStorageFull
      : failed !== null
        ? f.saveFailed
        : attempted && !valid
          ? f.fixErrors
          : null;
  return (
    <>
      <FieldError>{attempted && rateBlocked && valid && t.currency.rate.saveBlocked}</FieldError>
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
          {busy
            ? t.common.saving
            : failed !== null
              ? t.common.tryAgain
              : editing
                ? f.saveChanges
                : f.save}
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
