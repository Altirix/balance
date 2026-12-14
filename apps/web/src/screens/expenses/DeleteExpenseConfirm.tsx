import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ExpenseRecord } from '@balance/core';
import { deleteExpense } from '../../features/expenses/actions';
import { navigateUp } from '../../features/navigation/up';
import { t } from '../../i18n';
import { Notice } from './fields';

interface DeleteExpenseConfirmProps {
  groupId: string;
  memberId: string;
  record: ExpenseRecord;
  /** Live refunds that go with the expense. */
  refundCount: number;
  onKeep: () => void;
}

/**
 * "Delete this expense?" with "Yes, delete it" and "Keep it", on the expense detail and on Edit
 * expense (its header trash button). A delete takes the live refunds with it, then goes to Expenses.
 */
export function DeleteExpenseConfirm(props: DeleteExpenseConfirmProps) {
  const d = t.expenses.detail;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await deleteExpense(
        { groupId: props.groupId, memberId: props.memberId },
        props.record.id,
        props.record.version,
      );
      navigateUp(navigate, '/expenses');
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
      className="confirm"
    >
      <h2 id="confirm-title">{d.confirmTitle}</h2>
      <p id="confirm-body">
        {d.confirmBody}
        {props.refundCount > 0 ? ` ${t.refunds.confirmAlso(props.refundCount)}` : ''}
      </p>
      {failed ? (
        <Notice tone="error" role="alert">
          {d.deleteFailed}
        </Notice>
      ) : null}
      <div className="button-row">
        <button
          type="button"
          className="button button--danger"
          disabled={busy}
          onClick={() => void remove()}
        >
          {d.confirmYes}
        </button>
        <button type="button" className="button button--secondary" autoFocus onClick={props.onKeep}>
          {d.confirmNo}
        </button>
      </div>
    </div>
  );
}
