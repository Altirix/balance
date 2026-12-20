import type { ReactElement } from 'react';
import { useGroupView, type GroupView } from '../features/settlements/group-view';
import { t } from '../i18n';
import { NotFound, type Gone } from './NotFound';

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
