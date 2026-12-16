import { useState } from 'react';
import { useNavigate } from '../../app/router';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { forgetLastCurrency } from '../../features/currency/last';
import { countWaiting } from '../../group/local';
import { leaveGroupOnDevice } from '../../group/security';
import { t } from '../../i18n';

const s = t.security.leave;

/**
 * Settings section "Leave group on this device" (security review F11). The confirm sheet says
 * how many changes would be lost because the server does not have them yet.
 */
export function LeaveGroupSection({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  const name = useLiveQuery(async () => (await getDb().groups.get(groupId))?.name, [groupId]);
  const [unsynced, setUnsynced] = useState<number | null>(null);

  async function leave() {
    await leaveGroupOnDevice(groupId);
    forgetLastCurrency(groupId);
    void navigate('/', { replace: true });
  }

  return (
    <section aria-labelledby="leave-title" className="stack">
      <h2 id="leave-title">{s.title}</h2>
      <p className="field__hint">{s.about}</p>
      <p>
        <button
          type="button"
          className="button button--danger"
          onClick={() => void countWaiting(groupId).then(setUnsynced)}
        >
          {s.action}
        </button>
      </p>
      {unsynced === null ? null : (
        <ConfirmSheet
          title={s.confirmTitle}
          closeLabel={t.common.cancel}
          name={name ?? ''}
          yes={s.confirm}
          failed={s.errorFailed}
          onYes={leave}
          onClose={() => setUnsynced(null)}
        >
          <p>{s.about}</p>
          <p className={unsynced > 0 ? 'field__error' : undefined}>
            {unsynced > 0 ? s.confirmUnsynced(unsynced) : s.confirmSynced}
          </p>
        </ConfirmSheet>
      )}
    </section>
  );
}
