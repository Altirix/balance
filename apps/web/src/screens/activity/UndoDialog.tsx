import { useId, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import {
  submitRemoval,
  submitRollback,
  type PreparedRemoval,
  type PreparedRollback,
} from '../../features/activity/rollback';
import type { Who } from '../../group/queue';
import '../../styles/activity.css';
import { useModal } from '../../components/useModal';

interface ShellProps {
  title: string;
  body: string;
  /** The changes or counts, with the column heads; the first cell of a row is its head. */
  table: { caption: string; head: string[]; rows: (string | number)[][] };
  /** What shows instead of an empty table. */
  emptyTable?: string;
  /** Sections between the table and the balances. */
  children?: ReactNode;
  effects: PreparedRollback['effects'];
  notes: string[];
  failedText: string;
  confirmLabel: string;
  cancelLabel: string;
  submit: () => Promise<unknown>;
  /** Called after the event is in the outbox. */
  onDone: () => void;
  /** Called when the member keeps things as they are. */
  onCancel: () => void;
}

/**
 * Confirm step of an undo (05 User flows j, k): what changes, what happens to balances, and the
 * confirm button, which queues the undo event so it works offline. Modal: focus moves in, Tab
 * stays inside, Escape keeps things as they are, focus goes back.
 */
export function UndoShell(p: ShellProps) {
  const titleId = useId();
  const bodyId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { rootRef, keepRef, onKeyDown } = useModal(p.onCancel, busy);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await p.submit();
      p.onDone();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div className="rollback-backdrop">
      <div
        ref={rootRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="rollback"
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="rollback__title">
          {p.title}
        </h2>
        <p id={bodyId}>{p.body}</p>
        {p.table.rows.length === 0 ? (
          <p>{p.emptyTable}</p>
        ) : (
          <table className="rollback__table">
            <caption className="sr-only">{p.table.caption}</caption>
            <thead>
              <tr>
                {p.table.head.map((head) => (
                  <th scope="col" key={head}>
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.table.rows.map(([head, ...cells], i) => (
                <tr key={i}>
                  <th scope="row">{head}</th>
                  {cells.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {p.children}
        <ListSection
          id={`${titleId}-balances`}
          title={t.common.balancesAfterUndo}
          items={p.effects.map((effect) => effect.text)}
          empty={t.common.balancesDoNotChange}
        />
        {p.notes.map((note) => (
          <p className="rollback__note" key={note}>
            {note}
          </p>
        ))}
        {failed ? (
          <p className="rollback__error" role="alert">
            {p.failedText}
          </p>
        ) : null}
        <div className="button-row">
          <button type="button" className="button" disabled={busy} onClick={() => void confirm()}>
            {busy ? t.common.saving : p.confirmLabel}
          </button>
          <button
            type="button"
            className="button button--secondary"
            ref={keepRef}
            disabled={busy}
            onClick={p.onCancel}
          >
            {p.cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A titled list in the dialog, or the `empty` line when it has no items. */
export function ListSection(props: {
  id: string;
  title: string;
  body?: string;
  items: readonly string[];
  empty?: string;
}) {
  return (
    <section aria-labelledby={props.id}>
      <h3 id={props.id} className="rollback__subtitle">
        {props.title}
      </h3>
      {props.body === undefined ? null : <p>{props.body}</p>}
      {props.items.length === 0 ? (
        <p>{props.empty}</p>
      ) : (
        <ul className="rollback__effects">
          {props.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface RollbackProps {
  prepared: PreparedRollback;
  who: Who;
  /** The log says "Undo this change", a conflict "Restore other version". */
  confirmLabel: string;
  /** Extra line, for example that later changes are dropped. */
  warning?: string | undefined;
  onDone: () => void;
  onCancel: () => void;
}

/** Confirm step of an undo: the changes as a before and after table, and the new balances. */
export function RollbackDialog({ prepared, who, confirmLabel, warning, ...rest }: RollbackProps) {
  const u = t.activity.undo;
  return (
    <UndoShell
      {...rest}
      title={u.dialogTitle}
      body={
        prepared.versionDate === ''
          ? u.dialogBodyNoDate(prepared.name)
          : u.dialogBody(prepared.name, prepared.versionDate)
      }
      table={{
        caption: u.changesLabel,
        head: [t.common.what, t.common.now, u.colAfter],
        rows: prepared.rows.map((row) => [row.label, row.now, row.after]),
      }}
      emptyTable={u.noChanges}
      effects={prepared.effects}
      notes={warning === undefined ? [u.historyNote] : [warning, u.historyNote]}
      failedText={u.failed}
      confirmLabel={confirmLabel}
      cancelLabel={u.cancel}
      submit={() => submitRollback(who, prepared)}
    />
  );
}

interface RemovalProps {
  prepared: PreparedRemoval;
  who: Who;
  onDone: () => void;
  onCancel: () => void;
}

/**
 * Confirm step of undoing a new expense, payment or recurring bill: the item goes from active to
 * deleted, with the balances after. The delete shows in the log with its own undo.
 */
export function RemovalDialog({ prepared, who, ...rest }: RemovalProps) {
  const u = t.activity.undo;
  const r = u.remove;
  const notes = [
    ...(prepared.refunds > 0 ? [r.refunds(prepared.refunds)] : []),
    ...(prepared.entityType === 'recurring' ? [r.billRuns] : []),
    u.historyNote,
  ];
  return (
    <UndoShell
      {...rest}
      title={r.title[prepared.entityType]}
      body={r.body(prepared.name)}
      table={{
        caption: u.changesLabel,
        head: [t.common.what, t.common.now, u.colAfter],
        rows: [[t.common.status, t.common.active, t.common.deleted]],
      }}
      effects={prepared.effects}
      notes={notes}
      failedText={u.failed}
      confirmLabel={r.confirm}
      cancelLabel={u.cancel}
      submit={() => submitRemoval(who, prepared)}
    />
  );
}
