import { t } from '../i18n';
import { ChevronLeftIcon } from './icons';
import { UpLink } from './UpLink';

/** The group list ("Your groups"): the parent of every top-level group tab. */
export const GROUPS_PATH = '/';

/**
 * Back on the five top-level tabs of a group (Balances, Expenses, Activity, Summary, More): up to
 * the group list. The same framed button as Back on any other screen, in the same place, so a
 * tab's parent is the group list as an inner screen's parent is its tab.
 */
export function GroupsBack() {
  return (
    <UpLink
      to={GROUPS_PATH}
      label={t.common.backToGroups}
      className="icon-button icon-button--framed screen-bar__back"
    >
      <ChevronLeftIcon />
    </UpLink>
  );
}
