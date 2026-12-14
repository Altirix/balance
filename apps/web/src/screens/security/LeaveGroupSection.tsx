import { useState } from 'react';
import { useNavigate } from '../../app/router';
import { forgetLastCurrency } from '../../features/currency/last';
import { countWaiting } from '../../group/local';
import { leaveGroupOnDevice } from '../../group/security';
import { t } from '../../i18n';

const s = t.security.leave;

/**
 * Settings section "Leave group on this device" (security review F11). Asks first, and says how
 * many changes would be lost because the server does not have them yet.
 */
export function LeaveGroupSection({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  const [unsynced, setUnsynced] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    setError(null);
    setUnsynced(await countWaiting(groupId));
  }

  async function leave() {
    setBusy(true);
    try {
      await leaveGroupOnDevice(groupId);
      forgetLastCurrency(groupId);
      void navigate('/', { replace: true });
    } catch {
      setError(s.errorFailed);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="leave-title" className="stack">
      <h2 id="leave-title">{s.title}</h2>
      <p className="field__hint">{s.about}</p>
      {unsynced === null ? (
        <p>
          <button type="button" className="button button--danger" onClick={() => void ask()}>
            {s.action}
          </button>
        </p>
      ) : (
        <div
          role="alertdialog"
          aria-labelledby="leave-confirm-title"
          className="notice notice--warning stack"
        >
          <h3 id="leave-confirm-title">{s.confirmTitle}</h3>
          <p className={unsynced > 0 ? 'field__error' : undefined}>
            {unsynced > 0 ? s.confirmUnsynced(unsynced) : s.confirmSynced}
          </p>
          <div className="button-row">
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void leave()}
            >
              {s.confirm}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={busy}
              onClick={() => setUnsynced(null)}
            >
              {t.common.cancel}
            </button>
          </div>
          {error === null ? null : (
            <p role="alert" className="field__error">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
