import { Navigate, useNavigate } from '../../app/router';
import { unlockStoredGroup } from '../../features/security';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { PinEntry } from './PinEntry';

/**
 * `/unlock`: enter the group PIN again for the group on this device, after a member changed the
 * PIN and the grant of this device stopped working. The outbox waits and syncs after it.
 */
export function Unlock() {
  const session = useGroupSession();
  const navigate = useNavigate();
  if (session.status === 'loading') return null;
  if (session.status === 'none') return <Navigate to="/" replace />;
  const groupId = session.group.group_id;
  return (
    <PinEntry
      body={t.security.unlock.again}
      submit={(pin) => unlockStoredGroup(groupId, pin)}
      onUnlocked={() => {
        navigate(session.status === 'ready' ? '/group' : '/who', { replace: true }).catch(
          reportError,
        );
      }}
    />
  );
}
