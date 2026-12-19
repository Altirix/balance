import { SectionLabel } from '../../components/Card';
import type { ProjectionState } from '@balance/core';
import { CategoryTile } from '../../components/CategoryTile';
import { deletedMeta, deletedRows, type DeletedRow } from '../../features/categories/pages';
import { categoryVisual } from '../../features/categories/visual';
import { restoreDeleted, useDeletedDays } from '../../features/categories/deleted';
import type { Who } from '../../features/categories';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';
import { notSaved } from '../../features/layout/submit';
import { useTask } from '../../features/layout/task';

/**
 * Deleted · N at the bottom of Categories (gap 103, board CategoriesDeleted): faded rows with when
 * they went and how many expenses keep them, and Restore. A deleted parent hides its
 * sub-categories with it. Restore undoes the delete, as the activity log would.
 */
export function DeletedList({
  state,
  who,
  onNotice,
}: {
  state: ProjectionState;
  who: Who;
  onNotice: (notice: string) => void;
}) {
  const p = t.categories.pages;
  const rows = deletedRows(state);
  const timeZone = state.group?.data.time_zone ?? 'UTC';
  const days = useDeletedDays(rows, timeZone);
  const restoring = useTask(notSaved);
  if (rows.length === 0) return null;

  function restore(row: DeletedRow) {
    restoring.run(async () => {
      await restoreDeleted(who, state, row, timeZone);
      onNotice(p.restored(row.name));
    });
  }

  return (
    <section aria-labelledby="categories-deleted">
      <SectionLabel id="categories-deleted">{p.deletedHeading(rows.length)}</SectionLabel>
      <ul className="cat-page__card" aria-labelledby="categories-deleted">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="cat-page__row" data-faded="true">
              <CategoryTile visual={categoryVisual(state, row.id)} size="sheet" />
              <span className="cat-page__text">
                <span className="cat-page__name">{row.name}</span>
                <span className="cat-page__meta">
                  {deletedMeta(row, days.get(row.eventId) ?? null)}
                </span>
              </span>
              <button
                type="button"
                className="cat-page__restore"
                aria-label={p.restoreLabel(row.name)}
                onClick={() => restore(row)}
              >
                {p.restore}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Notice tone="error" role="alert" className="cat-page__notice">
        {restoring.problem && p.restoreFailed}
      </Notice>
    </section>
  );
}
