import { useRef, useState } from 'react';
import { useNavigate } from '../../app/router';
import { ActionRow, InfoRow, NavRow, RowGroup } from '../../components/Card';
import {
  KeyIcon,
  LinkIcon,
  LockIcon,
  PhoneIcon,
  SignOutIcon,
  TrashIcon,
} from '../../components/icons';
import { useIsDemoGroup } from '../../features/demo';
import type { ProjectionState } from '@balance/core';
import { t } from '../../i18n';
import { GroupLinkSheet, GroupPinSheet, LeaveGroupSheet, usePinSet } from '../security';
import type { WhoAreYouState } from '../who-are-you';
import { DeleteGroupSheet } from './DeleteGroup';

const CHANGE_STATE: WhoAreYouState = { change: true };

type Sheet = 'pin' | 'link' | 'leave' | 'delete';

const SHEETS = {
  pin: GroupPinSheet,
  link: GroupLinkSheet,
  leave: LeaveGroupSheet,
  delete: DeleteGroupSheet,
} satisfies Record<Sheet, unknown>;

interface GroupSettingsProps {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  /** Whether the server offers accounts (D52): "Your account" then ends Access. */
  accounts: boolean;
}

/**
 * The group's settings on the More tab (card-reuse sheet 02): Access (who this device is, PIN,
 * link, account) and Leave or delete. PIN and link open their sheets; Leave and Delete are red
 * rows that open their confirm sheets. The public demo group (D36) has no PIN, link or delete:
 * those rows say why instead, and open nothing.
 */
export function GroupSettings({ groupId, memberId, state, accounts }: GroupSettingsProps) {
  const navigate = useNavigate();
  const pinSet = usePinSet(groupId);
  const demo = useIsDemoGroup();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const s = t.screens.settings;
  const refused = t.demo.refused;
  const me = state.members[memberId]?.data.name;
  const open = (next: Sheet) => () => {
    opener.current = document.activeElement as HTMLElement | null;
    setSheet(next);
  };
  const pinValue = pinSet === undefined ? undefined : pinSet ? s.pinOn : s.pinOff;
  const Open = sheet === null ? null : SHEETS[sheet];
  return (
    <>
      <RowGroup id="more-access" heading={t.screens.more.accessHeading}>
        <li>
          <ActionRow
            label={me === undefined ? s.unknownMember : s.youAre(me)}
            sub={s.deviceSub}
            value={t.common.change}
            Icon={PhoneIcon}
            onClick={() => void navigate('/who', { state: CHANGE_STATE })}
          />
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupPin} sub={refused.security} Icon={LockIcon} />
          ) : (
            <ActionRow
              label={t.common.groupPin}
              sub={s.pinSub}
              value={pinValue}
              Icon={LockIcon}
              onClick={open('pin')}
            />
          )}
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupLink} sub={refused.security} Icon={LinkIcon} />
          ) : (
            <ActionRow
              label={t.common.groupLink}
              sub={s.linkSub}
              Icon={LinkIcon}
              onClick={open('link')}
            />
          )}
        </li>
        {accounts ? (
          <li>
            <NavRow
              to="/account"
              label={t.common.yourAccount}
              sub={t.account.moreSub}
              Icon={KeyIcon}
            />
          </li>
        ) : null}
      </RowGroup>
      <RowGroup id="more-leave" heading={s.leaveHeading}>
        <li>
          <ActionRow
            label={t.security.leave.title}
            sub={s.leaveSub}
            Icon={SignOutIcon}
            danger
            onClick={open('leave')}
          />
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.deleteGroup} sub={refused.delete} Icon={TrashIcon} />
          ) : (
            <ActionRow
              label={t.common.deleteGroup}
              sub={s.deleteSub}
              Icon={TrashIcon}
              danger
              onClick={open('delete')}
            />
          )}
        </li>
      </RowGroup>
      {Open === null ? null : (
        <Open groupId={groupId} returnRef={opener} onClose={() => setSheet(null)} />
      )}
    </>
  );
}
