import { useId, useState, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ExpenseRecord, ProjectionState } from '@balance/core';
import { CloseIcon, TrashIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { deleteExpense } from '../../features/expenses/actions';
import { formatAmount } from '../../features/expenses/format';
import { memberName } from '../../features/expenses/members';
import { payerNamesOf } from '../../features/expenses/view';
import { navigateUp } from '../../features/navigation/up';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { Notice } from './fields';
import '../../styles/category-sheet.css';
import '../../styles/delete-sheet.css';

interface DeleteExpenseSheetProps {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  record: ExpenseRecord;
  /** Live refunds that go with the expense. */
  refundCount: number;
  today: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/** "Marta, Tiago and Ines" (board EditExpenseDelete). */
function andList(names: readonly string[]): string {
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Everyone whose balance the expense moves: its payers and its shares, in group order. */
function touched(state: ProjectionState, record: ExpenseRecord): string[] {
  const ids = new Set(
    [...record.data.payers, ...record.data.shares]
      .filter((l) => l.amount !== 0)
      .map((l) => l.member_id as string),
  );
  return Object.keys(state.members)
    .filter((id) => ids.has(id))
    .concat([...ids].filter((id) => !(id in state.members)))
    .map((id) => memberName(state, id));
}

/**
 * Delete on Edit expense (board EditExpenseDelete): a sheet over the form with the expense, who
 * the delete moves, its refunds, that Activity can undo it, and one red "Yes, delete it". The ×
 * keeps the expense. A delete takes the live refunds with it, then goes to Expenses.
 */
export function DeleteExpenseSheet(props: DeleteExpenseSheetProps) {
  const d = t.expenses.detail;
  const uid = useId();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, busy, props.returnRef);
  const { data } = props.record;
  const ways = data.shares.filter((s) => s.amount !== 0).length;
  const meta = d.sheetMeta(
    formatShortDate(data.expense_date, props.today),
    t.expenses.list.severalPaid(payerNamesOf(props.state, data.payers)),
    ways,
  );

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
      className="cat-sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) props.onClose();
      }}
    >
      <div
        ref={rootRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        aria-describedby={`${uid}-body`}
        className="cat-sheet delete-sheet"
        onKeyDown={onKeyDown}
      >
        <span className="cat-sheet__grab" aria-hidden="true" />
        <div className="cat-sheet__head">
          <h2 id={`${uid}-title`} className="cat-sheet__title">
            {d.confirmTitle}
          </h2>
          <button
            ref={keepRef}
            type="button"
            className="icon-button"
            aria-label={d.sheetClose}
            disabled={busy}
            onClick={props.onClose}
          >
            <CloseIcon className="icon" />
          </button>
        </div>
        <div className="delete-sheet__card">
          <span className="delete-sheet__text">
            <span className="delete-sheet__name">{data.title}</span>
            <span className="delete-sheet__meta">{meta}</span>
          </span>
          <span className="delete-sheet__amount">
            {formatAmount(Math.abs(data.amount), data.currency)}
          </span>
        </div>
        <p id={`${uid}-body`} className="delete-sheet__body">
          {d.sheetBalances(andList(touched(props.state, props.record)))}
          {props.refundCount > 0 ? ` ${d.sheetRefunds(props.refundCount)}` : ''} {d.sheetUndo}
        </p>
        {failed ? (
          <Notice tone="error" role="alert">
            {d.deleteFailed}
          </Notice>
        ) : null}
        <button
          type="button"
          className="button button--block button--danger delete-sheet__yes"
          disabled={busy}
          onClick={() => void remove()}
        >
          <TrashIcon className="icon" />
          {d.confirmYes}
        </button>
      </div>
    </div>
  );
}
