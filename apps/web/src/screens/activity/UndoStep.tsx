import { useId } from 'react';
import { createStore, useOwned } from '../../state/store';
import { Notice } from '../../components/Notice';
import {
  planUndo,
  sendUndo,
  type ActivityEntry,
  type ActivityModel,
  type UndoStep,
  type Undoer,
} from '../../features/activity';
import type { PreparedBatchRollback } from '../../features/activity/rollback';
import { t } from '../../i18n';
import {
  ListSection,
  RemovalDialog,
  RollbackDialog,
  UndoShell,
  type DialogProps,
} from './UndoDialog';

const a = t.activity;

/**
 * Undo from Activity, on the list (a delete's round button, a phone's panel) or in the change
 * panel beside it: `start` plans the undo of an entry, `view` is the notice when it can't be done,
 * or its confirm step.
 */
export function useUndoStep(model: ActivityModel | undefined, who: Undoer | null) {
  const steps = useOwned(() => createStore<UndoStep | null>(null));
  const step = steps.use();
  const close = () => steps.set(null);
  // The same function until the model changes, so the memoized rows are not drawn again.
  const start = useOwned(
    () =>
      model === undefined || who === null
        ? { run: undefined }
        : { run: (entry: ActivityEntry) => steps.set(planUndo(model, entry)) },
    who === null ? null : model,
  );
  const view =
    step === null ? null : step.kind === 'unavailable' ? (
      <Notice tone="error" look="bar" role="alert" className="activity__alert">
        {a.undo.unavailable}
      </Notice>
    ) : who === null ? null : (
      <OpenDialog step={step} who={who} close={close} />
    );
  return { start: start.run, view };
}

/** The confirm step that is open. */
function OpenDialog({
  step,
  who,
  close,
}: {
  step: Exclude<UndoStep, { kind: 'unavailable' }>;
  who: Undoer;
  close: () => void;
}) {
  const props = { submit: () => sendUndo(who, step), onDone: close, onCancel: close };
  if (step.kind === 'remove') return <RemovalDialog prepared={step.prepared} {...props} />;
  if (step.kind === 'batch') return <BatchRollbackDialog prepared={step.prepared} {...props} />;
  return (
    <RollbackDialog
      prepared={step.prepared}
      who={who}
      confirmLabel={step.newest ? t.common.undoThisChange : a.undo.confirmRestoreBefore}
      warning={step.newest ? undefined : a.undo.dropsLater}
      onDone={close}
      onCancel={close}
    />
  );
}

/**
 * Confirm step of "Undo import" (03 Data model 5b): what the import added, which of it was
 * edited since, and the balances after. Confirm queues one `batch.rolled_back`, and for a backup
 * restore the rollbacks that bring the group's own data back. Here, not in UndoDialog.tsx: its
 * copy (t.splitwise) loads with this lazy screen.
 */
function BatchRollbackDialog({
  prepared,
  ...rest
}: DialogProps & { prepared: PreparedBatchRollback }) {
  const u = t.splitwise.undo;
  const editedId = useId();
  const restore = prepared.restore;
  const counts: [string, number][] = restore
    ? [
        [u.expensesRemoved, prepared.expenses],
        [u.paymentsRemoved, prepared.payments],
        [u.members, prepared.members],
        [u.expensesBack, prepared.backExpenses],
        [u.paymentsBack, prepared.backPayments],
      ]
    : [
        [t.common.expenses, prepared.expenses],
        [t.common.payments, prepared.payments],
        [u.members, prepared.members],
      ];
  return (
    <UndoShell
      {...rest}
      title={restore ? u.restoreTitle : u.dialogTitle}
      body={restore ? u.restoreBody : u.dialogBody}
      table={{
        caption: restore ? u.restoreCounts : u.countsLabel,
        head: [t.common.what, u.colCount],
        rows: counts.map(([head, count]) => ({ head, cells: [count] })),
      }}
      effects={prepared.effects}
      notes={[u.historyNote]}
      failedText={u.failed}
      confirmLabel={restore ? u.restoreConfirm : t.common.undoImport}
      cancelLabel={restore ? u.restoreCancel : u.cancel}
    >
      {prepared.edited.length > 0 ? (
        <ListSection
          id={editedId}
          title={u.editedTitle}
          body={u.editedBody}
          items={prepared.edited}
        />
      ) : null}
    </UndoShell>
  );
}
