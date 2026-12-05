import { useState } from 'react';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { formatPlannedDate, keepGroup, usePlannedDeletion } from './planned-date';

const s = t.groupDelete.retention;

/**
 * Non-blocking warning of the inactive group rule (O3): "This group will be deleted on DATE
 * unless someone adds an entry", with "Keep group". Shown only while the server reports a date.
 * It sits in the page flow like the other banners and never covers an action.
 */
export function RetentionBanner() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  const { date, clear } = usePlannedDeletion(groupId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  if (groupId === null || date === null) return null;

  async function keep(id: string) {
    setBusy(true);
    setError(false);
    const ok = await keepGroup(id);
    setBusy(false);
    if (ok) clear();
    else setError(true);
  }

  return (
    <div className="update-banner" role="status" aria-label={s.label}>
      <p className="update-banner__text">{s.body(formatPlannedDate(date))}</p>
      <button
        type="button"
        className="button button--secondary"
        disabled={busy}
        onClick={() => void keep(groupId)}
      >
        {busy ? s.keeping : s.keep}
      </button>
      {error ? (
        <p role="alert" className="field__error">
          {s.failed}
        </p>
      ) : null}
    </div>
  );
}
