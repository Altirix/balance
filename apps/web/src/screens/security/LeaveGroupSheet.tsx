import { useEffect, useState, type RefObject } from 'react';
import { useNavigate } from '../../app/router';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { SignOutIcon } from '../../components/icons';
import { forgetLastCurrency } from '../../features/currency/last';
import { countWaiting } from '../../sync/waiting';
import { leaveGroupOnDevice } from '../../group/security';
import { t } from '../../i18n';

const s = t.security.leave;

/**
 * "Leave group on this device" (security review F11, board SettingsLeave): the confirm sheet says how many changes
 * would be lost because the server does not have them yet.
 */
export function LeaveGroupSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { groupId } = props;
  const navigate = useNavigate();
  const [unsynced, setUnsynced] = useState<number | null>(null);

  useEffect(() => {
    void countWaiting(groupId).then(setUnsynced);
  }, [groupId]);

  async function leave() {
    await leaveGroupOnDevice(groupId);
    forgetLastCurrency(groupId);
    void navigate('/', { replace: true });
  }

  if (unsynced === null) return null;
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
