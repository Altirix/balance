import { useRef, useState, type ComponentType } from 'react';
import type { ProjectionState } from '@balance/core';
import { useLocation, useNavigate } from '../../app/router';
import { ActionRow, InfoRow, NavRow, RowGroup } from '../../components/Card';
import {
  ArchiveIcon,
  BanknoteIcon,
  BookmarkIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  PhoneIcon,
  RepeatIcon,
  SignOutIcon,
  SwapIcon,
  TagIcon,
  TrashIcon,
  UsersIcon,
} from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { PageHeader } from '../../components/PageHeader';
import { SheetAsPage } from '../../components/SheetAsPage';
import { useIsDemoGroup } from '../../features/demo';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { EXPORT_PATH } from '../../features/export/constants';
import { useAccountsAvailable } from '../../features/instance';
import { useWide } from '../../features/layout/wide';
import { billSchedule, liveBills } from '../../features/recurring';
import { activeMembers } from '../../features/roster';
import { usePinSet } from '../../features/security';
import { t } from '../../i18n';
import { GroupLinkSheet, GroupPinSheet, LeaveGroupSheet } from '../security';
import type { WhoAreYouState } from '../who-are-you';
import { DeleteGroupSheet } from './DeleteGroup';

const m = t.screens.more;
const s = t.screens.settings;
const MORE_PATH = '/more';
const CHANGE_STATE: WhoAreYouState = { change: true };

/** More's steps that open a sheet on a phone, and a page beside the More list on a wide window. */
const MORE_SHEETS = {
  pin: { Sheet: GroupPinSheet, path: '/more/pin' },
  link: { Sheet: GroupLinkSheet, path: '/more/link' },
  leave: { Sheet: LeaveGroupSheet, path: '/more/leave' },
  delete: { Sheet: DeleteGroupSheet, path: '/more/delete' },
} as const;

type MoreSheet = keyof typeof MORE_SHEETS;

/** How many avatars the group card stacks (board More draws four). */
const CARD_AVATARS = 4;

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
  Icon: ComponentType<{ className?: string }>;
}

/**
 * The More tab (board More): a card with the group's people, then grouped rows: Group (with the
 * currency), Data, Access and Leave or delete. The whole row is the link.
 */
export function More() {
  const ctx = useGroupView();
  const today = ctx?.today;
  const accounts = useAccountsAvailable();
  const rows: Row[] = [
    // The group list, to switch group: on a phone the group name is only on Balances.
    { to: '/', label: t.common.yourGroups, Icon: SwapIcon },
    { to: '/more/members', label: t.common.members, Icon: UsersIcon },
    { to: '/more/categories', label: t.common.categories, Icon: TagIcon },
    { to: '/more/presets', label: t.common.presets, Icon: BookmarkIcon },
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
      {ctx && today ? <GroupCard state={ctx.state} memberId={ctx.memberId} today={today} /> : null}
      <RowGroup id="more-group" heading={t.common.group}>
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
      </RowGroup>
      <RowGroup id="more-data" heading={m.dataHeading}>
        <li>
          <NavRow
            to={EXPORT_PATH}
            label={t.common.yourData}
            sub={m.yourDataSub}
            Icon={ArchiveIcon}
          />
        </li>
      </RowGroup>
      {ctx ? <GroupSettings ctx={ctx} accounts={accounts} /> : null}
    </section>
  );
}

/** The first four avatars and "+N" (board MoreAvatarsPlusN), the name, and "4 members · EUR · you are Marta". */
function GroupCard({
  state,
  memberId,
  today,
}: {
  state: ProjectionState;
  memberId: string;
  today: string;
}) {
  const members = activeMembers(state, today);
  const me = state.members[memberId]?.data.name ?? '';
  return (
    <div className="more-group">
      <div className="more-group__avatars" aria-hidden="true">
        {members.slice(0, CARD_AVATARS).map((member) => (
          <span key={member.id} className="more-group__ring">
            <MemberAvatar name={member.name} index={member.tone} className="more-group__avatar" />
          </span>
        ))}
        {members.length > CARD_AVATARS ? (
          <span className="more-group__ring more-group__ring--more">
            <span className="text-meta more-group__more">
              {m.moreMembers(members.length - CARD_AVATARS)}
            </span>
          </span>
        ) : null}
      </div>
      <div className="more-group__text">
        <p className="more-group__name">{state.group?.data.name}</p>
        <p className="more-group__line">
          {m.groupLine(members.length, state.group?.data.base_currency ?? '', me)}
        </p>
      </div>
    </div>
  );
}

/** What a step row shows: the same on a phone (a button) and a wide window (a link). */
type StepRow = Omit<Parameters<typeof ActionRow>[0], 'onClick'> & { danger?: boolean };

/**
 * Access (who this device is, PIN, link, account) and Leave or delete (card-reuse sheet 02). PIN,
 * link, Leave and Delete open their sheets, or on a wide window their page beside the More list.
 * "Your account" ends Access when the server offers accounts (D52, gap answer 39). The public demo
 * group (D36) has no PIN, link or delete: those rows say why, and open nothing.
 */
function GroupSettings({ ctx, accounts }: { ctx: GroupView; accounts: boolean }) {
  const { groupId } = ctx;
  const navigate = useNavigate();
  const pinSet = usePinSet(groupId);
  const demo = useIsDemoGroup();
  const wide = useWide();
  const [sheet, setSheet] = useState<MoreSheet | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const refused = t.demo.refused;
  const me = ctx.state.members[ctx.memberId]?.data.name;
  const step = (next: MoreSheet, row: StepRow) =>
    wide ? (
      <NavRow to={MORE_SHEETS[next].path} {...row} />
    ) : (
      <ActionRow
        {...row}
        onClick={() => {
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
          setSheet(next);
        }}
      />
    );
  const Open = sheet === null ? null : MORE_SHEETS[sheet].Sheet;
  const who: StepRow = {
    label: me === undefined ? s.unknownMember : s.youAre(me),
    sub: s.deviceSub,
    value: t.common.change,
    Icon: PhoneIcon,
  };
  return (
    <>
      <RowGroup id="more-access" heading={m.accessHeading}>
        <li>
          {wide ? (
            // Beside the More list on a wide window (app/routes.tsx).
            <NavRow to="/more/who" {...who} />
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
              value: pinSet === undefined ? undefined : pinSet ? s.pinOn : s.pinOff,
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
