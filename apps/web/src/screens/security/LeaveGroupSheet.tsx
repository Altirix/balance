import type { RefObject } from 'react';
import { useNavigate } from '../../app/router';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { SignOutIcon } from '../../components/icons';
import { leaveGroup, useUnsentCount } from '../../features/security';
import { t } from '../../i18n';

const s = t.security.leave;

/** "Leave group on this device" (F11, board SettingsLeave), with the changes it would lose. */
export function LeaveGroupSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { groupId } = props;
  const navigate = useNavigate();
  const unsynced = useUnsentCount(groupId);

  async function leave() {
    await leaveGroup(groupId);
    await navigate('/', { replace: true });
  }

  if (unsynced === undefined) return null;
  return (
    <ConfirmSheet
      title={s.confirmTitle}
      closeLabel={t.common.cancel}
      yes={s.confirm}
      yesIcon={<SignOutIcon className="icon" />}
      failed={s.errorFailed}
      onYes={leave}
      onClose={props.onClose}
      returnRef={props.returnRef}
    >
      <p>{s.about}</p>
      <p className={unsynced > 0 ? 'field__error' : undefined}>
        {unsynced > 0 ? s.confirmUnsynced(unsynced) : s.confirmSynced}
      </p>
    </ConfirmSheet>
  );
}
