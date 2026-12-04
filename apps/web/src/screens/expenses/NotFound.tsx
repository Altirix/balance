import { Link } from 'react-router-dom';
import { t } from '../../i18n';

/** Shown when an expense ID matches no expense, or the expense was deleted. */
export function NotFound() {
  const c = t.expenses.common;
  return (
    <section aria-labelledby="screen-title">
      <h1 id="screen-title">{c.notFoundTitle}</h1>
      <p>{c.notFoundBody}</p>
      <Link className="button" to="/expenses">
        {c.toList}
      </Link>
    </section>
  );
}
