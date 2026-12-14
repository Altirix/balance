import { useId, useState } from 'react';
import { t } from '../../i18n';
import { submitBatchRollback, type PreparedBatchRollback } from '../../features/activity/rollback';
import '../../styles/activity.css';
import { useModal } from '../../components/useModal';

const u = t.splitwise.undo;

interface Props {
  prepared: PreparedBatchRollback;
  groupId: string;
  memberId: string;
  /** Called after the event is in the outbox. */
  onDone: () => void;
  /** Called when the member keeps the import. */
  onCancel: () => void;
}

/**
 * Confirm step of "Undo import" (05 User flows k, 03 Data model 5b): what the import added, which
 * of it was edited since, and the balances after. Confirm queues one `batch.rolled_back` event,
 * so it works offline. Same modal rules as `RollbackDialog`.
 */
export function BatchRollbackDialog({ prepared, groupId, memberId, onDone, onCancel }: Props) {
  const titleId = useId();
  const bodyId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { rootRef, keepRef, onKeyDown } = useModal(onCancel, busy);

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await submitBatchRollback({ groupId, memberId }, prepared);
      onDone();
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
          {u.dialogTitle}
        </h2>
        <p id={bodyId}>{u.dialogBody}</p>

        <table className="rollback__table">
          <caption className="sr-only">{u.countsLabel}</caption>
          <thead>
            <tr>
              <th scope="col">{t.common.what}</th>
              <th scope="col">{u.colCount}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{t.common.expenses}</th>
              <td>{prepared.expenses}</td>
            </tr>
            <tr>
              <th scope="row">{t.common.payments}</th>
              <td>{prepared.payments}</td>
            </tr>
            <tr>
              <th scope="row">{u.members}</th>
              <td>{prepared.members}</td>
            </tr>
          </tbody>
        </table>

        {prepared.edited.length > 0 ? (
          <section aria-labelledby={`${titleId}-edited`}>
            <h3 id={`${titleId}-edited`} className="rollback__subtitle">
              {u.editedTitle}
            </h3>
            <p>{u.editedBody}</p>
            <ul className="rollback__effects">
              {prepared.edited.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby={`${titleId}-balances`}>
          <h3 id={`${titleId}-balances`} className="rollback__subtitle">
            {t.common.balancesAfterUndo}
          </h3>
          {prepared.effects.length === 0 ? (
            <p>{t.common.balancesDoNotChange}</p>
          ) : (
            <ul className="rollback__effects">
              {prepared.effects.map((effect) => (
                <li key={effect.memberId}>{effect.text}</li>
              ))}
            </ul>
          )}
        </section>

        <p className="rollback__note">{u.historyNote}</p>
        {failed ? (
          <p className="rollback__error" role="alert">
            {u.failed}
          </p>
        ) : null}

        <div className="button-row">
          <button type="button" className="button" disabled={busy} onClick={() => void confirm()}>
            {busy ? t.common.saving : t.common.undoImport}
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
