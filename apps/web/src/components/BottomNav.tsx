import { NavLink } from 'react-router-dom';
import { t } from '../i18n';

export const NAV_ITEMS = [
  { to: '/group', label: t.nav.balances, end: true },
  { to: '/expenses', label: t.nav.expenses, end: false },
  { to: '/activity', label: t.nav.activity, end: false },
  { to: '/summaries', label: t.nav.summaries, end: false },
  { to: '/more', label: t.nav.more, end: false },
] as const;

/** Same five tabs on every group screen. NavLink sets aria-current="page" on the active one. */
export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label={t.nav.label}>
      <ul className="bottom-nav__list">
        {NAV_ITEMS.map((item) => (
          <li key={item.to} className="bottom-nav__item">
            <NavLink to={item.to} end={item.end} className="bottom-nav__link">
              <span className="bottom-nav__icon" aria-hidden="true" />
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
