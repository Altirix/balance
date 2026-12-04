import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../../i18n';
import { submitRollback, type PreparedRollback } from '../../features/activity/rollback';
import '../../styles/activity.css';

const u = t.activity.undo;

interface Props {
  prepared: PreparedRollback;
  groupId: string;
  memberId: string;
  /** Wording of the confirm button: the log says "Undo this change", a conflict "Restore other version". */
  confirmLabel: string;
  /** Extra line for the confirm step, for example that later changes are dropped. */
  warning?: string;
  /** Called after the event is in the outbox. */
  onDone: () => void;
  /** Called when the member keeps things as they are. */
  onCancel: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Confirm step of an undo (05 User flows j): what changes, as a before and after table, and what
 * happens to balances. Confirm queues an `entity.rolled_back` event, so it works offline.
 * Modal: focus moves in, Tab stays inside, Escape keeps things as they are, focus goes back.
 */
export function RollbackDialog({
  prepared,
  groupId,
  memberId,
  confirmLabel,
  warning,
  onDone,
  onCancel,
}: Props) {
  const titleId = useId();
  const bodyId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    keepRef.current?.focus();
    return () => {
      if (opener !== null && opener.isConnected) opener.focus();
    };
  }, []);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await submitRollback({ groupId, memberId }, prepared);
      onDone();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) {
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const body =
    prepared.versionDate === ''
      ? u.dialogBodyNoDate(prepared.name)
      : u.dialogBody(prepared.name, prepared.versionDate);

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
          {u.dialogTitle}
        </h2>
        <p id={bodyId}>{body}</p>

        {prepared.rows.length === 0 ? (
          <p>{u.noChanges}</p>
        ) : (
          <table className="rollback__table">
            <caption className="sr-only">{u.changesLabel}</caption>
            <thead>
              <tr>
                <th scope="col">{u.colField}</th>
                <th scope="col">{u.colNow}</th>
                <th scope="col">{u.colAfter}</th>
              </tr>
            </thead>
            <tbody>
              {prepared.rows.map((row, i) => (
                <tr key={i}>
                  <th scope="row">{row.label}</th>
                  <td>{row.now}</td>
                  <td>{row.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <section aria-labelledby={`${titleId}-balances`}>
          <h3 id={`${titleId}-balances`} className="rollback__subtitle">
            {u.balancesTitle}
          </h3>
          {prepared.effects.length === 0 ? (
            <p>{u.balancesNone}</p>
          ) : (
            <ul className="rollback__effects">
              {prepared.effects.map((effect) => (
                <li key={effect.memberId}>{effect.text}</li>
              ))}
            </ul>
          )}
        </section>

        {warning === undefined ? null : <p className="rollback__note">{warning}</p>}
        <p className="rollback__note">{u.historyNote}</p>
        {failed ? (
          <p className="rollback__error" role="alert">
            {u.failed}
          </p>
        ) : null}

        <div className="button-row">
          <button type="button" className="button" disabled={busy} onClick={() => void confirm()}>
            {busy ? u.saving : confirmLabel}
          </button>
          <button
            type="button"
            className="button button--secondary"
            ref={keepRef}
            disabled={busy}
            onClick={onCancel}
          >
            {u.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
