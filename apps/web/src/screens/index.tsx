import { Link } from 'react-router-dom';
import { Placeholder } from './Placeholder';
import { t } from '../i18n';

/*
 * One export per screen in the screen map (docs/05 section 2).
 * A later unit replaces the body of its screen, or moves it to its own file and
 * changes the import in app/routes.tsx. Routes stay the same.
 */

export { Landing } from './landing';
export { CreateGroup } from './create-group';
export { WhoAreYou } from './who-are-you';

export { GroupHome, SettleUp } from './balances';
export { Pay } from './pay';

export { AddExpense, EditExpense, ExpenseDetail, Expenses } from './expenses';
export { Activity, DeletedView } from './activity';
export { Summary as Summaries } from './summary';

export const More = () => (
  <Placeholder title={t.screens.more.title}>
    <ul className="link-list">
      <li>
        <Link to="/more/members">{t.screens.more.members}</Link>
      </li>
      <li>
        <Link to="/more/presets">{t.presets.title}</Link>
      </li>
      <li>
        <Link to="/more/recurring">{t.recurring.title}</Link>
      </li>
      <li>
        <Link to="/more/settings">{t.screens.more.settings}</Link>
      </li>
    </ul>
  </Placeholder>
);

export { Members } from './members';
export { PresetEditor, Presets } from './presets';
export { Recurring, RecurringEditor } from './recurring';
export { GroupDeleted, Settings } from './settings';

export { JoinLink } from './join';
export { Unlock } from './security';

export function NotFound() {
  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">{t.screens.notFound.title}</h1>
      <p>{t.screens.notFound.body}</p>
      <Link className="button" to="/">
        {t.screens.notFound.home}
      </Link>
    </section>
  );
}
