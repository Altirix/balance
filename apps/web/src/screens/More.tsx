import type { ComponentType } from 'react';
import { useAccountsAvailable } from '../features/instance';
import { useGroupSession } from '../group/session';
import { t } from '../i18n';
import { PageHeader } from '../components/PageHeader';
import { ChildLink } from '../components/ChildLink';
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
  Icon: ComponentType<{ className?: string }>;
}

const m = t.screens.more;

const SECTIONS: { id: string; heading: string; rows: Row[] }[] = [
  {
    id: 'group',
    heading: m.groupHeading,
    rows: [
      { to: '/more/members', label: m.members, Icon: UsersIcon },
      { to: '/more/categories', label: t.categories.moreLink, Icon: TagIcon },
      { to: '/more/presets', label: t.presets.title, Icon: BookmarkIcon },
      { to: '/more/recurring', label: t.recurring.title, Icon: RepeatIcon },
    ],
  },
  {
    id: 'data',
    heading: m.dataHeading,
    rows: [
      { to: '/more/export', label: m.exportImport, Icon: DownloadIcon },
      { to: '/more/import', label: m.importOther, Icon: UploadIcon },
    ],
  },
  {
    id: 'settings',
    heading: m.settingsHeading,
    rows: [{ to: '/more/settings', label: m.settings, Icon: ShieldIcon }],
  },
];

/** The account row (D51), shown only when the server offers accounts. */
const ACCOUNT_ROW: Row = { to: '/account', label: t.account.moreLink, Icon: KeyIcon };

/** The More tab: the group name, then grouped rows. The whole row is the link. */
export function More() {
  const session = useGroupSession();
  const groupName =
    session.status === 'ready' || session.status === 'no-member' ? session.group.name : null;
  const accounts = useAccountsAvailable();
  const sections = accounts
    ? SECTIONS.map((s) => (s.id === 'settings' ? { ...s, rows: [ACCOUNT_ROW, ...s.rows] } : s))
    : SECTIONS;

  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={m.title} />
      {groupName === null ? null : <p className="more__group-name">{groupName}</p>}
      {sections.map((section) => (
        <section key={section.id} className="more__section" aria-labelledby={`more-${section.id}`}>
          <h2 id={`more-${section.id}`} className="more__heading">
            {section.heading}
          </h2>
          <ul className="more__list">
            {section.rows.map(({ to, label, Icon }) => (
              <li key={to}>
                {/* Back on each of these returns to More, also where its fixed parent is
                    another screen (Export and the import live under Settings). */}
                <ChildLink to={to} className="more__row">
                  <Icon className="icon more__row-icon" />
                  <span className="more__row-label">{label}</span>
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
