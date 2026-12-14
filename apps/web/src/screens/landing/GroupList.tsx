import { useNavigate } from 'react-router-dom';
import { setActiveGroupId } from '../../db/identity';
import { formatAmount, formatSigned } from '../../features/settlements/money';
import { ChildLink } from '../../components/ChildLink';
import { ChevronRightIcon, PlusIcon } from '../../components/icons';
import { t } from '../../i18n';
import type { DeviceGroup } from './device-groups';
import { lastActivityText } from './when';

const s = t.screens.landing;

interface GroupListProps {
  groups: DeviceGroup[];
  /** Only the server operator creates groups (D36): no "Create group" row. */
  closed: boolean;
  wide: boolean;
}

/** The returning start screen: boards LandingReturning and LandingDesktopReturning. */
export function GroupList({ groups, closed, wide }: GroupListProps) {
  return (
    <div className={wide ? 'landing-groups landing-groups--wide' : 'landing-groups'}>
      <p className="landing__eyebrow landing-groups__count">{s.yourGroups(groups.length)}</p>
      <h1 id="screen-title" className="landing-groups__title">
        {s.welcomeBack}
      </h1>
      <ul className="landing-groups__list" aria-label={s.groupsLabel}>
        {groups.map((group) => (
          <li key={group.groupId} className="landing-groups__item">
            <GroupRow group={group} />
          </li>
        ))}
        {closed ? null : (
          <li className="landing-groups__item">
            <ChildLink className="landing-groups__create" to="/new">
              <PlusIcon className="landing-groups__create-icon" />
              {t.common.createGroup}
            </ChildLink>
          </li>
        )}
      </ul>
    </div>
  );
}

function GroupRow({ group }: { group: DeviceGroup }) {
  const navigate = useNavigate();
  const when = group.lastActivity === null ? null : lastActivityText(group.lastActivity);
  const people = s.people(group.people);

  // The guard of the group screens sends a group without a chosen member to "Who are you".
  async function open() {
    await setActiveGroupId(group.groupId);
    void navigate('/group');
  }

  return (
    <a
      className="landing-group"
      href="/group"
      onClick={(event) => {
        event.preventDefault();
        void open();
      }}
    >
      <span className="landing-group__tile" aria-hidden="true">
        {Array.from(group.name)[0]?.toUpperCase()}
      </span>
      <span className="landing-group__text">
        <span className="landing-group__name">{group.name}</span>
        <span className="landing-group__meta">
          {when === null || when === '' ? people : s.rowMeta(people, when)}
        </span>
      </span>
      {group.amount === null ? (
        // Board LandingReturningNoName: this device has not picked a name in the group yet.
        <span className="landing-group__who">{t.common.whoAreYou}</span>
      ) : (
        <span className="landing-group__balance" data-direction={group.direction ?? 'settled'}>
          <span className="landing-group__amount">
            {group.amount === 0
              ? formatAmount(0, group.currency)
              : formatSigned(group.amount, group.currency)}
          </span>
          <span className="landing-group__state">
            {group.direction === 'owes'
              ? s.youOwe
              : group.direction === 'owed'
                ? s.youAreOwed
                : t.common.settled}
          </span>
        </span>
      )}
      <ChevronRightIcon className="landing-group__chevron" />
    </a>
  );
}
