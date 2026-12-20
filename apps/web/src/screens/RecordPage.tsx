import type { ReactElement } from 'react';
import { Link } from '../app/router';
import { StatusPage } from '../components/StatusPage';
import { useGroupView, type GroupView } from '../features/settlements/group-view';
import { t } from '../i18n';

interface Gone {
  /** The page's heading; "Page not found" when the body says what is gone. */
  title?: string;
  body: string;
  back: { to: string; label: string };
  /** The record went while the screen was open: the line is read out at once. */
  alert?: boolean;
}

/** The 404 page (board NotFound): an unknown path, or a record of the group that is gone. */
export function NotFound({
  title = t.screens.notFound.title,
  body = t.screens.notFound.body,
  back = { to: '/', label: t.common.goToStart },
  alert = false,
}: Partial<Gone>) {
  return (
    <StatusPage
      mark={{ code: '404' }}
      title={title}
      text={<p role={alert ? 'alert' : undefined}>{body}</p>}
      action={
        <Link className="button" to={back.to}>
          {back.label}
        </Link>
      }
    />
  );
}

/** An expense of the route that is not in the group, or was deleted. */
export const EXPENSE_GONE: Gone = {
  title: t.common.expenseNotFound,
  body: t.expenses.common.notFoundBody,
  back: { to: '/expenses', label: t.common.backToExpenses },
};

/** The record, unless it was deleted. */
export const live = <R extends { deleted: boolean }>(record: R | undefined): R | null =>
  record === undefined || record.deleted ? null : record;

type Found<R> = { g: GroupView; record: R; page?: undefined } | { page: ReactElement | null };

/**
 * The record a screen shows, from the route: `page` is what shows instead, `loading` while the
 * group loads and the 404 page when `find` finds nothing.
 */
export function useRecord<R>(
  find: (g: GroupView) => R | null | undefined,
  gone: Gone,
  loading: ReactElement | null = null,
): Found<R> {
  const g = useGroupView();
  if (g === null) return { page: loading };
  const record = find(g);
  return record === null || record === undefined ? { page: <NotFound {...gone} /> } : { g, record };
}
