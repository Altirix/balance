import { lazy, Suspense, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { refundStatus, type ExpenseRecord, type ProjectionState } from '@balance/core';
import { TrashIcon } from '../../components/icons';
import { t } from '../../i18n';

const DeleteExpenseSheet = lazy(() =>
  import('./DeleteExpenseSheet').then((m) => ({ default: m.DeleteExpenseSheet })),
);

/** The trash in the header of Edit expense and its delete sheet (boards EditExpense, EditExpenseDelete). */
export function DeleteAction(props: {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  record: ExpenseRecord;
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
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
      {open
        ? createPortal(
            <Suspense fallback={null}>
              <DeleteExpenseSheet
                {...props}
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
