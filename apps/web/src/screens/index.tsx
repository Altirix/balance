import { Link, Navigate } from 'react-router-dom';
import { Placeholder } from './Placeholder';
import { t } from '../i18n';

/*
 * One export per screen in the screen map (docs/05 section 2).
 * A later unit replaces the body of its screen, or moves it to its own file and
 * changes the import in app/routes.tsx. Routes stay the same.
 */

export function Landing() {
  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">{t.screens.landing.title}</h1>
      <p>{t.screens.landing.tagline}</p>
      <p>
        <Link className="button" to="/new">
          {t.screens.landing.create}
        </Link>
      </p>
      <p className="screen__placeholder">{t.screens.landing.openLinkHint}</p>
    </section>
  );
}

export const CreateGroup = () => <Placeholder title={t.screens.createGroup.title} />;
export const WhoAreYou = () => <Placeholder title={t.screens.whoAreYou.title} />;

export const GroupHome = () => (
  <Placeholder title={t.screens.groupHome.title}>
    <ul className="link-list">
      <li>
        <Link to="/group/add">{t.screens.addExpense.title}</Link>
      </li>
      <li>
        <Link to="/group/settle">{t.screens.settleUp.title}</Link>
      </li>
    </ul>
  </Placeholder>
);

export const AddExpense = () => <Placeholder title={t.screens.addExpense.title} />;
export const SettleUp = () => <Placeholder title={t.screens.settleUp.title} />;
export const Expenses = () => <Placeholder title={t.screens.expenses.title} />;
export const Activity = () => <Placeholder title={t.screens.activity.title} />;
export const Summaries = () => <Placeholder title={t.screens.summaries.title} />;

export const More = () => (
  <Placeholder title={t.screens.more.title}>
    <ul className="link-list">
      <li>
        <Link to="/more/members">{t.screens.more.members}</Link>
      </li>
      <li>
        <Link to="/more/settings">{t.screens.more.settings}</Link>
      </li>
    </ul>
  </Placeholder>
);

export const Members = () => <Placeholder title={t.screens.members.title} />;
export const Settings = () => <Placeholder title={t.screens.settings.title} />;

/** A group link lands on /g. The token is already stored, so go to "Who are you". */
export const JoinLink = () => <Navigate to="/who" replace />;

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
