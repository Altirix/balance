import { Link } from '../app/router';
import { t } from '../i18n';
import { StatusPage } from '../components/StatusPage';

/*
 * One export per screen in the screen map (docs/05 section 2).
 * A later unit replaces the body of its screen, or moves it to its own file and
 * changes the import in app/routes.tsx. Routes stay the same.
 * Rarely used screens are not here: app/routes.tsx loads them on first use (app/lazy.tsx).
 */

export { GroupHome, MemberBalance } from './balances';
export { AddExpense, EditExpense, Expenses } from './expenses';

export function NotFound() {
  return (
    <StatusPage
      mark={{ code: '404' }}
      title={t.screens.notFound.title}
      text={<p>{t.screens.notFound.body}</p>}
      action={
        <Link className="button" to="/">
          {t.common.goToStart}
        </Link>
      }
    />
  );
}
