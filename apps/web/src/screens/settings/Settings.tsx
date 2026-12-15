import { useRef, useState } from 'react';
import { useNavigate } from '../../app/router';
import { ActionRow, InfoRow, NavRow, RowGroup } from '../../components/Card';
import {
  BanknoteIcon,
  DownloadIcon,
  SignOutIcon,
  LinkIcon,
  LockIcon,
  PhoneIcon,
  TrashIcon,
  UploadIcon,
} from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { useIsDemoGroup } from '../../features/demo';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { useGroupState } from '../../features/expenses/state';
import { loadJob } from '../../features/import';
import { useGroupSession } from '../../group/session';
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

/**
 * Settings and privacy (card-reuse sheet 02): More-style rows. Who you are opens Who are you;
 * PIN and link open their sheets; Leave and Delete are red rows that open their confirm sheets.
 * The public demo group (D36) has no PIN, link, import, or delete: those rows say why instead.
 */
export function Settings() {
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : null;
  return (
    <section aria-labelledby="screen-title" className="more more--settings">
      <PageHeader title={t.common.settingsAndPrivacy} backTo="/more" />
      {groupId === null || session.status !== 'ready' ? null : (
        <SettingsRows groupId={groupId} memberId={session.memberId} />
      )}
    </section>
  );
}

function SettingsRows({ groupId, memberId }: { groupId: string; memberId: string }) {
  const navigate = useNavigate();
  const state = useGroupState(groupId);
  const pinSet = usePinSet(groupId);
  // An import that did not finish goes on from the wizard (F13).
  const unfinished = useLiveQuery(
    async () => (await loadJob(groupId, getDb())) !== null,
    [groupId],
    false,
  );
  const demo = useIsDemoGroup();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  if (state === undefined) return null;

  const s = t.screens.settings;
  const refused = t.demo.refused;
  const me = state.members[memberId]?.data.name;
  const open = (next: Sheet) => () => {
    opener.current = document.activeElement as HTMLElement | null;
    setSheet(next);
  };
  const pinValue = pinSet === undefined ? undefined : pinSet ? s.pinOn : s.pinOff;
  const importLabel = unfinished ? t.splitwise.entry.continue : t.common.importFromAnotherApp;

  const Open = sheet === null ? null : SHEETS[sheet];
  // In the demo group a refused row says why, and opens nothing.
  return (
    <>
      <RowGroup id="settings-device" heading={t.common.thisDevice}>
        <li>
          <ActionRow
            label={me === undefined ? s.unknownMember : s.youAre(me)}
            sub={s.deviceSub}
            value={t.common.change}
            Icon={PhoneIcon}
            onClick={() => void navigate('/who', { state: CHANGE_STATE })}
          />
        </li>
      </RowGroup>
      <RowGroup id="settings-group" heading={t.common.group}>
        <li>
          <InfoRow
            label={t.common.groupCurrency}
            sub={s.currencySub}
            value={state.group?.data.base_currency}
            Icon={BanknoteIcon}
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
      </RowGroup>
      <RowGroup id="settings-data" heading={t.screens.more.dataHeading}>
        <li>
          <NavRow to="/more/export" label={t.common.exportAndImport} Icon={DownloadIcon} />
        </li>
        <li>
          {demo ? (
            <InfoRow label={importLabel} sub={refused.import} Icon={UploadIcon} />
          ) : (
            <NavRow
              to="/more/import"
              label={importLabel}
              sub={unfinished ? t.splitwise.entry.unfinished : t.screens.more.importOtherSub}
              Icon={UploadIcon}
            />
          )}
        </li>
      </RowGroup>
      <RowGroup id="settings-leave" heading={s.leaveHeading}>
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
