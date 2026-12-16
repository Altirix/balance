import type { ComponentType } from 'react';
import { useExpenseScreenContext } from '../features/expenses/state';
import { billSchedule, liveBills } from '../features/recurring';
import { dateInZone } from '../group/events';
import { activeMembers } from '../group/local';
import type { ProjectionState } from '@balance/core';
import { useAccountsAvailable } from '../features/instance';
import { t } from '../i18n';
import { PageHeader } from '../components/PageHeader';
import { ChildLink } from '../components/ChildLink';
import { MemberAvatar } from '../components/MemberAvatar';
import {
  BookmarkIcon,
  ChevronRightIcon,
  DownloadIcon,
  KeyIcon,
  RepeatIcon,
  ShieldIcon,
  TagIcon,
  UploadIcon,
  UsersIcon,
} from '../components/icons';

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

/** The account row (D52), shown only when the server offers accounts. */
const ACCOUNT_ROW: Row = {
  to: '/account',
  label: t.common.yourAccount,
  sub: t.account.moreSub,
  Icon: KeyIcon,
};

function sections(
  recurring: string | undefined,
  accounts: boolean,
): { id: string; heading: string; rows: Row[] }[] {
  return [
    {
      id: 'group',
      heading: t.common.group,
      rows: [
        { to: '/more/members', label: t.common.members, Icon: UsersIcon },
        { to: '/more/categories', label: t.common.categories, Icon: TagIcon },
        { to: '/more/presets', label: t.common.presets, Icon: BookmarkIcon },
        { to: '/more/recurring', label: t.recurring.title, sub: recurring, Icon: RepeatIcon },
      ],
    },
    {
      id: 'data',
      heading: m.dataHeading,
      rows: [
        { to: '/more/export', label: t.common.exportAndImport, Icon: DownloadIcon },
        {
          to: '/more/import',
          label: t.common.importFromAnotherApp,
          sub: m.importOtherSub,
          Icon: UploadIcon,
        },
      ],
    },
    {
      id: 'settings',
      heading: t.common.settings,
      rows: [
        ...(accounts ? [ACCOUNT_ROW] : []),
        {
          to: '/more/settings',
          label: t.common.settingsAndPrivacy,
          sub: m.settingsSub,
          Icon: ShieldIcon,
        },
      ],
    },
  ];
}

/**
 * The More tab (board More): a card with the group's people, then grouped rows. The whole row is
 * the link. "Your account" leads Settings when the server offers accounts (gap answer 39).
 */
export function More() {
  const ctx = useExpenseScreenContext();
  const today = ctx ? dateInZone(ctx.timeZone) : null;
  const recurring = ctx && today ? recurringLine(ctx.state, today) : undefined;
  const accounts = useAccountsAvailable();

  return (
    <section aria-labelledby="screen-title" className="more">
      <PageHeader title={t.common.moreText} />
      {ctx && today ? <GroupCard state={ctx.state} memberId={ctx.memberId} today={today} /> : null}
      {sections(recurring, accounts).map((section) => (
        <section key={section.id} className="more__section" aria-labelledby={`more-${section.id}`}>
          <h2 id={`more-${section.id}`} className="more__heading">
            {section.heading}
          </h2>
          <ul className="more__list">
            {section.rows.map(({ to, label, sub, Icon }) => (
              <li key={to}>
                {/* Back on each of these returns to More, also where its fixed parent is
                    another screen (Export and the import live under Settings). */}
                <ChildLink to={to} className="more__row">
                  <Icon className="icon more__row-icon" />
                  <span className="more__row-text">
                    <span className="more__row-label">{label}</span>
                    {sub === undefined ? null : <span className="more__row-sub">{sub}</span>}
                  </span>
                  <ChevronRightIcon className="icon more__row-chevron" />
                </ChildLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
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
