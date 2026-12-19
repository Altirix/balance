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
import { useWide } from '../../features/layout/wide';
import { usePinSet } from '../../features/security';
import type { WhoAreYouState } from '../who-are-you';
import { MORE_SHEETS, type MoreSheet } from './more-sheets';

const CHANGE_STATE: WhoAreYouState = { change: true };

/** "You are X · Change" beside the More list on a wide window (app/routes.tsx). */
const WHO_PAGE = '/more/who';

/** What a row of a step shows: the same on a phone (a button) and a wide window (a link). */
type StepRow = Omit<Parameters<typeof ActionRow>[0], 'onClick'> & { danger?: boolean };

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
 * rows that open their confirm sheets. On a wide window each opens as a page beside the More
 * list instead, like More's other rows (screens/settings/SheetPage.tsx). The public demo group (D36) has no PIN, link or delete:
 * those rows say why instead, and open nothing.
 */
export function GroupSettings({ groupId, memberId, state, accounts }: GroupSettingsProps) {
  const navigate = useNavigate();
  const pinSet = usePinSet(groupId);
  const demo = useIsDemoGroup();
  const wide = useWide();
  const [sheet, setSheet] = useState<MoreSheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const s = t.screens.settings;
  const refused = t.demo.refused;
  const me = state.members[memberId]?.data.name;
  const open = (next: MoreSheet) => () => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement ? active : null;
    setSheet(next);
  };
  /** A row that opens a sheet on a phone, and its page beside the list on a wide window. */
  const step = (next: MoreSheet, row: StepRow) =>
    wide ? (
      <NavRow to={MORE_SHEETS[next].path} {...row} />
    ) : (
      <ActionRow {...row} onClick={open(next)} />
    );
  const pinValue = pinSet === undefined ? undefined : pinSet ? s.pinOn : s.pinOff;
  const Open = sheet === null ? null : MORE_SHEETS[sheet].Sheet;
  const who: StepRow = {
    label: me === undefined ? s.unknownMember : s.youAre(me),
    sub: s.deviceSub,
    value: t.common.change,
    Icon: PhoneIcon,
  };
  return (
    <>
      <RowGroup id="more-access" heading={t.screens.more.accessHeading}>
        <li>
          {wide ? (
            <NavRow to={WHO_PAGE} {...who} />
          ) : (
            <ActionRow
              {...who}
              onClick={() => {
                navigate('/who', { state: CHANGE_STATE }).catch(reportError);
              }}
            />
          )}
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupPin} sub={refused.security} Icon={LockIcon} />
          ) : (
            step('pin', {
              label: t.common.groupPin,
              sub: s.pinSub,
              value: pinValue,
              Icon: LockIcon,
            })
          )}
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupLink} sub={refused.security} Icon={LinkIcon} />
          ) : (
            step('link', { label: t.common.groupLink, sub: s.linkSub, Icon: LinkIcon })
          )}
        </li>
        {accounts ? (
          <li>
            <NavRow
              to="/more/account"
              label={t.common.yourAccount}
              sub={t.account.moreSub}
              Icon={KeyIcon}
            />
          </li>
        ) : null}
      </RowGroup>
      <RowGroup id="more-leave" heading={s.leaveHeading}>
        <li>
          {step('leave', {
            label: t.security.leave.title,
            sub: s.leaveSub,
            Icon: SignOutIcon,
            danger: true,
          })}
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.deleteGroup} sub={refused.delete} Icon={TrashIcon} />
          ) : (
            step('delete', {
              label: t.common.deleteGroup,
              sub: s.deleteSub,
              Icon: TrashIcon,
              danger: true,
            })
          )}
        </li>
      </RowGroup>
      {Open === null ? null : (
        <Open groupId={groupId} returnRef={opener} onClose={() => setSheet(null)} />
      )}
    </>
  );
}
