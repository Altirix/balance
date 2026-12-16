import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { refundStatus, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { TrashIcon } from '../../components/icons';
import { preloaded } from '../../app/lazy';
import { t } from '../../i18n';

// Delete works offline, so its sheet is fetched with the screens (preloaded).
const DeleteExpenseSheet = lazy(
  preloaded(() => import('./DeleteExpenseSheet').then((m) => ({ default: m.DeleteExpenseSheet }))),
);

/**
 * The trash in the header of Edit expense, or Delete on the expense detail, and the delete sheet
 * (boards EditExpense, EditExpenseDelete).
 */
export function DeleteAction(props: {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  record: ExpenseRecord;
  today: string;
  /** The header trash on Edit expense, or the red Delete button on the expense detail. */
  look?: 'trash' | 'button';
}) {
  const { look = 'trash', ...sheet } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      {look === 'trash' ? (
        <button
          ref={ref}
          type="button"
          className="icon-button icon-button--framed header-delete"
          aria-label={t.expenses.detail.delete}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <TrashIcon className="icon" />
        </button>
      ) : (
        <button
          ref={ref}
          type="button"
          className="button button--secondary detail-delete"
          aria-label={t.expenses.detail.delete}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <TrashIcon className="icon" />
          {t.expenses.detail.deleteShort}
        </button>
      )}
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <DeleteExpenseSheet
                {...sheet}
                refundCount={refundStatus(props.state, props.record.id)?.refunds.length ?? 0}
                returnRef={ref}
                onClose={() => setOpen(false)}
              />
            </Suspense>,
            document.body,
          )
        : null}
    </>
  );
}
