import { Link, useLocation, useNavigate } from '../app/router';
import { previousPath } from '../features/navigation/up';
import { t } from '../i18n';
import { ChevronLeftIcon } from './icons';

/** The group list ("Your groups"). */
const GROUPS_PATH = '/';
/** The group's home tab, Balances. */
const HOME_PATH = '/group';

/**
 * Back on the five top-level tabs of a group (Balances, Expenses, Activity, Summary, More): to the
 * screen the person was on before, as the browser's Back would. With no earlier screen in this
 * tab (opened from a link, or after a reload), it goes to the group's home instead, and from the
 * home to the group list, so it never leaves the app. The same framed button as Back on any
 * other screen, in the same place.
 */
export function TabBack() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const fallback = pathname === HOME_PATH ? GROUPS_PATH : HOME_PATH;
  return (
    <Link
      to={fallback}
      replace
      className="icon-button icon-button--framed screen-bar__back"
      aria-label={t.common.backToPrevious}
      onClick={(event) => {
        // Read at the tap: the trail moves as the person goes from screen to screen.
        if (previousPath() === null) return;
        event.preventDefault();
        // A step back in the history has nothing to report back to this button.
        Promise.resolve(navigate(-1)).catch(() => undefined);
      }}
    >
      <ChevronLeftIcon />
    </Link>
  );
}
