import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';

/** Shown when an expense ID matches no expense, or the expense was deleted. */
export function NotFound() {
  const c = t.expenses.common;
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={c.notFoundTitle} backTo="/expenses" />
      <p>{c.notFoundBody}</p>
      <Link className="button" to="/expenses">
        {c.toList}
      </Link>
    </section>
  );
}
