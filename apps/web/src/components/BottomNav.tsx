import { NavLink } from '../app/router';
import { t } from '../i18n';
import { ActivityIcon, ChartIcon, MoreIcon, ReceiptIcon, ScalesIcon } from './icons';

export const NAV_ITEMS = [
  // A person's page and the sheets under /group belong to Balances (board Person: Balances lit).
  { to: '/group', Icon: ScalesIcon, label: t.common.balances, end: false },
  { to: '/expenses', Icon: ReceiptIcon, label: t.common.expenses, end: false },
  { to: '/activity', Icon: ActivityIcon, label: t.common.activity, end: false },
  { to: '/summaries', Icon: ChartIcon, label: t.nav.summaries, end: false },
  { to: '/more', Icon: MoreIcon, label: t.common.moreText, end: false },
] as const;

/** Same five tabs on every group screen. NavLink sets aria-current="page" on the active one. */
export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label={t.common.group}>
      <ul className="bottom-nav__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to} className="bottom-nav__item">
            <NavLink to={item.to} end={item.end} className="bottom-nav__link">
              <item.Icon className="bottom-nav__icon" />
              <span className="bottom-nav__label">{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The same five tabs as text in the header pill of a wide window (boards Desktop*). */
export function HeaderTabs() {
  return (
    <nav className="header-tabs" aria-label={t.common.group}>
      <ul className="header-tabs__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.end} className="header-tabs__link">
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
