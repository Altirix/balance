import type { ComponentType } from 'react';
import { useExpenseScreenContext } from '../features/expenses/state';
import { billSchedule, liveBills } from '../features/recurring';
import { dateInZone } from '../group/events';
import { activeMembers } from '../features/roster';
import type { ProjectionState } from '@balance/core';
import { useAccountsAvailable } from '../features/instance';
import { t } from '../i18n';
import { PageHeader } from '../components/PageHeader';
import { InfoRow, NavRow, RowGroup } from '../components/Card';
import { MemberAvatar } from '../components/MemberAvatar';
import {
  ArchiveIcon,
  BanknoteIcon,
  BookmarkIcon,
  RepeatIcon,
  TagIcon,
  UsersIcon,
} from '../components/icons';
import { EXPORT_PATH } from '../features/export/constants';
import { GroupSettings } from './settings/GroupSettings';

interface Row {
  to: string;
  label: string;
  /** A second line under the label, when the board draws one. */
  sub?: string;
  Icon: ComponentType<{ className?: string }>;
}

const m = t.screens.more;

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

function groupRows(recurring: string | undefined): Row[] {
  return [
    { to: '/more/members', label: t.common.members, Icon: UsersIcon },
    { to: '/more/categories', label: t.common.categories, Icon: TagIcon },
    { to: '/more/presets', label: t.common.presets, Icon: BookmarkIcon },
    { to: '/more/recurring', label: t.recurring.title, sub: recurring, Icon: RepeatIcon },
  ];
}

const YOUR_DATA: Row = {
  to: EXPORT_PATH,
  label: t.common.yourData,
  sub: m.yourDataSub,
  Icon: ArchiveIcon,
};

/**
 * The More tab (board More): a card with the group's people, then grouped rows: Group (with the
 * group currency), Data ("Your data"), Access and Leave or delete. The whole row is the link.
 * "Your account" ends Access when the server offers accounts (gap answer 39).
 */
export function More() {
  const ctx = useExpenseScreenContext();
  const today = ctx ? dateInZone(ctx.timeZone) : null;
  const recurring = ctx && today ? recurringLine(ctx.state, today) : undefined;
  const accounts = useAccountsAvailable();

  return (
    <section aria-labelledby="screen-title" className="more">
      <PageHeader title={t.common.moreText} tabBack />
      {ctx && today ? <GroupCard state={ctx.state} memberId={ctx.memberId} today={today} /> : null}
      <RowGroup id="more-group" heading={t.common.group}>
        {groupRows(recurring).map((row) => (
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
          <NavRow {...YOUR_DATA} />
        </li>
      </RowGroup>
      {ctx ? (
        <GroupSettings
          groupId={ctx.groupId}
          memberId={ctx.memberId}
          state={ctx.state}
          accounts={accounts}
        />
      ) : null}
    </section>
  );
}

interface GroupCardProps {
  state: ProjectionState;
  memberId: string;
  today: string;
}

/** The group: the first four avatars and "+N" (board MoreAvatarsPlusN), its name, and "4 members · EUR · you are Marta". */
function GroupCard({ state, memberId, today }: GroupCardProps) {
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
            <span className="more-group__more">{m.moreMembers(members.length - CARD_AVATARS)}</span>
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
