import { useRef, useState, type ComponentType, type ReactNode } from 'react';
import type { ProjectionState } from '@balance/core';
import { useLocation, useNavigate } from '../../app/router';
import { ActionRow, InfoRow, NavRow, RowGroup } from '../../components/Card';
import {
  ArchiveIcon,
  BanknoteIcon,
  BellIcon,
  BookmarkIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  ReceiptIcon,
  RepeatIcon,
  SignOutIcon,
  SwapIcon,
  TagIcon,
  TrashIcon,
  UsersIcon,
} from '../../components/icons';
import { MemberStack } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { SheetAsPage } from '../../components/SheetAsPage';
import { useIsDemoGroup } from '../../features/demo';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { EXPORT_PATH } from '../../features/export/constants';
import { useAccountsAvailable, usePushAvailable } from '../../features/instance';
import { useWide } from '../../features/layout/wide';
import { usePushKinds } from '../../features/push';
import { billSchedule, liveBills } from '../../features/recurring';
import { activeMembers } from '../../features/roster';
import { usePinSet } from '../../features/security';
import { t } from '../../i18n';
import { GroupLinkSheet, GroupPinSheet, LeaveGroupSheet } from '../security';
import { NotificationsSheet } from '../push/NotificationsSheet';
import { DeleteGroupSheet } from './DeleteGroup';

const m = t.screens.more;
const s = t.screens.settings;
const MORE_PATH = '/more';

/** More's steps that open a sheet on a phone, and a page beside the More list on a wide window. */
const MORE_SHEETS = {
  notifications: { Sheet: NotificationsSheet, path: '/more/notifications' },
  pin: { Sheet: GroupPinSheet, path: '/more/pin' },
  link: { Sheet: GroupLinkSheet, path: '/more/link' },
  leave: { Sheet: LeaveGroupSheet, path: '/more/leave' },
  delete: { Sheet: DeleteGroupSheet, path: '/more/delete' },
} as const;

type MoreSheet = keyof typeof MORE_SHEETS;

/** How many avatars the Members row stacks before "+N" (board MoreAvatarsPlusN). */
const STACK_AVATARS = 4;

/** "2 active", "2 active · 1 paused" or "None yet" (gap answer 40): ended bills do not count. */
function recurringLine(state: ProjectionState, today: string): string {
  let active = 0;
  let paused = 0;
  for (const bill of liveBills(state)) {
    const status = billSchedule(state, bill, today).status;
    if (status === 'active') active += 1;
    else if (status === 'paused') paused += 1;
  }
  if (active === 0 && paused === 0) return m.recurringNone;
  return paused === 0 ? m.recurringActive(active) : m.recurringPaused(active, paused);
}

interface Row {
  to: string;
  label: string;
  sub?: string;
  value?: ReactNode;
  Icon: ComponentType<{ className?: string }>;
}

/**
 * The More tab (board More): this group's rows first, under its name (Members with its people,
 * the currency and the group's data), then Access, Leave or delete, and last You: the person's
 * own things, the same in every group. The whole row is the link.
 */
export function More() {
  const ctx = useGroupView();
  const today = ctx?.today;
  const accounts = useAccountsAvailable();
  const push = usePushAvailable();
  const demo = useIsDemoGroup();
  const kinds = usePushKinds(ctx?.groupId ?? '');
  const members = ctx && today ? activeMembers(ctx.state, today) : [];
  const me = ctx ? (ctx.state.members[ctx.memberId]?.data.name ?? '') : '';
  const rows: Row[] = [
    {
      to: '/more/members',
      label: t.common.members,
      sub: ctx ? m.membersLine(members.length, me) : undefined,
      value: <MemberStack members={members} max={STACK_AVATARS} />,
      Icon: UsersIcon,
    },
    { to: '/more/categories', label: t.common.categories, Icon: TagIcon },
    { to: '/more/presets', label: t.common.presets, Icon: BookmarkIcon },
    { to: '/more/item-names', label: t.itemNames.title, Icon: ReceiptIcon },
    {
      to: '/more/recurring',
      label: t.recurring.title,
      sub: ctx && today ? recurringLine(ctx.state, today) : undefined,
      Icon: RepeatIcon,
    },
  ];

  return (
    <section aria-labelledby="screen-title" className="more">
      <PageHeader title={t.common.moreText} tabBack />
      <RowGroup id="more-group" heading={ctx?.state.group?.data.name ?? t.common.group}>
        {rows.map((row) => (
          <li key={row.to}>
            <NavRow {...row} />
          </li>
        ))}
        {ctx ? (
          <li>
            <InfoRow label={t.common.groupCurrency} value={ctx.currency} Icon={BanknoteIcon} />
          </li>
        ) : null}
        <li>
          <NavRow
            to={EXPORT_PATH}
            label={t.common.groupData}
            sub={m.groupDataSub}
            Icon={ArchiveIcon}
          />
        </li>
      </RowGroup>
      {ctx ? <GroupSettings ctx={ctx} /> : null}
      <RowGroup id="more-you" heading={m.youHeading}>
        <li>
          <NavRow to="/" label={t.common.yourGroups} Icon={SwapIcon} />
        </li>
        {push && ctx && !demo ? (
          <li>
            <StepRow
              step="notifications"
              groupId={ctx.groupId}
              label={t.common.notifications}
              sub={m.notificationsSub}
              value={
                kinds === undefined ? undefined : kinds.length > 0 ? s.pinOn : m.notificationsOff
              }
              Icon={BellIcon}
            />
          </li>
        ) : null}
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
    </section>
  );
}

/**
 * A row of one of More's steps: it opens its sheet on a phone, and its page beside the More list
 * on a wide window.
 */
function StepRow({
  step,
  groupId,
  ...row
}: Omit<Parameters<typeof ActionRow>[0], 'onClick'> & { step: MoreSheet; groupId: string }) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const { Sheet, path } = MORE_SHEETS[step];
  if (wide) return <NavRow to={path} {...row} />;
  return (
    <>
      <ActionRow
        {...row}
        onClick={() => {
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
          setOpen(true);
        }}
      />
      {open ? <Sheet groupId={groupId} returnRef={opener} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * Access (PIN, link) and Leave or delete (card-reuse sheet 02). PIN, link,
 * Leave and Delete open their sheets, or on a wide window their page beside the More list. The
 * public demo group (D36) has no PIN, link or delete: those rows say why, and open nothing.
 */
function GroupSettings({ ctx }: { ctx: GroupView }) {
  const { groupId } = ctx;
  const pinSet = usePinSet(groupId);
  const demo = useIsDemoGroup();
  const refused = t.demo.refused;
  return (
    <>
      <RowGroup id="more-access" heading={m.accessHeading}>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupPin} sub={refused.security} Icon={LockIcon} />
          ) : (
            <StepRow
              step="pin"
              groupId={groupId}
              label={t.common.groupPin}
              sub={s.pinSub}
              value={pinSet === undefined ? undefined : pinSet ? s.pinOn : s.pinOff}
              Icon={LockIcon}
            />
          )}
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.groupLink} sub={refused.security} Icon={LinkIcon} />
          ) : (
            <StepRow
              step="link"
              groupId={groupId}
              label={t.common.groupLink}
              sub={s.linkSub}
              Icon={LinkIcon}
            />
          )}
        </li>
      </RowGroup>
      <RowGroup id="more-leave" heading={s.leaveHeading}>
        <li>
          <StepRow
            step="leave"
            groupId={groupId}
            label={t.security.leave.title}
            sub={s.leaveSub}
            Icon={SignOutIcon}
            danger
          />
        </li>
        <li>
          {demo ? (
            <InfoRow label={t.common.deleteGroup} sub={refused.delete} Icon={TrashIcon} />
          ) : (
            <StepRow
              step="delete"
              groupId={groupId}
              label={t.common.deleteGroup}
              sub={s.deleteSub}
              Icon={TrashIcon}
              danger
            />
          )}
        </li>
      </RowGroup>
    </>
  );
}

/**
 * Group PIN, link, Leave and Delete as pages (`/more/pin`...): on a wide window they open beside
 * the More list (features/layout/panels.ts). The same sheet drawn as a page; closing goes to More.
 */
export function SheetPage() {
  const ctx = useGroupView();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const back = useRef<HTMLElement | null>(null);
  const Open = Object.values(MORE_SHEETS).find((sheet) => sheet.path === pathname)?.Sheet;
  if (ctx === null || Open === undefined) return null;
  return (
    <SheetAsPage.Provider value>
      <Open
        groupId={ctx.groupId}
        returnRef={back}
        onClose={() => {
          navigate(MORE_PATH, { replace: true }).catch(reportError);
        }}
      />
    </SheetAsPage.Provider>
  );
}
