import { Link } from '../app/router';
import { t } from '../i18n';
import { SwapIcon } from './icons';

/**
 * The group name at the head of a group's screens (header pill on a wide window, Balances on a
 * phone): a link to the group list, "Your groups", from anywhere in the group. The arrows after
 * the name say it switches group.
 */
export function GroupName({ name, dot = false }: { name: string; dot?: boolean }) {
  return (
    <Link to="/" className="app-brand" aria-label={t.common.yourGroupsFrom(name)}>
      {dot ? <span className="group-dot" aria-hidden="true" /> : null}
      <span className="app-brand__name">{name}</span>
      <SwapIcon className="app-brand__switch" />
    </Link>
  );
}
