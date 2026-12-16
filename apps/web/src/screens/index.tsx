import { Link } from 'react-router-dom';
import { t } from '../i18n';
import { PageHeader } from '../components/PageHeader';

/*
 * One export per screen in the screen map (docs/05 section 2).
 * A later unit replaces the body of its screen, or moves it to its own file and
 * changes the import in app/routes.tsx. Routes stay the same.
 * Rarely used screens are not here: app/routes.tsx loads them on first use (app/lazy.tsx).
 */

export { Landing } from './landing';
export { CreateGroup } from './create-group';
export { WhoAreYou } from './who-are-you';

export { GroupHome, MemberBalance, SettleUp } from './balances';
export { AddExpense, EditExpense, ExpenseDetail, Expenses } from './expenses';

export { More } from './More';

export { JoinLink } from './join';

export function NotFound() {
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.screens.notFound.title} />
      <p>{t.screens.notFound.body}</p>
      <Link className="button" to="/">
        {t.screens.notFound.home}
      </Link>
    </section>
  );
}
