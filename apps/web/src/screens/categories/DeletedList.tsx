import { SectionLabel } from '../../components/Card';
import { useState } from 'react';
import { useLiveQuery } from '../../db/live';
import type { ProjectionState } from '@balance/core';
import { CategoryTile } from '../../components/CategoryTile';
import { prepareRestoreOther, submitRollback } from '../../features/activity/rollback';
import { deletedMeta, deletedRows, type DeletedRow } from '../../features/categories/pages';
import { categoryVisual } from '../../features/categories/visual';
import { getDb } from '../../db/schema';
import { dateInZone } from '../../group/events';
import { shortDatesFor } from '../../group/format';
import type { Who } from '../../group/queue';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';

/** The day each delete happened, from the log or the outbox, in the group time zone. */
function useDeletedDays(
  rows: readonly DeletedRow[],
  timeZone: string,
): ReadonlyMap<string, string> {
  const ids = rows.map((r) => r.eventId);
  const key = ids.join(',');
  return (
    useLiveQuery(async () => {
      const db = getDb();
      const [stored, queued] = await Promise.all([
        db.events.bulkGet(ids as Parameters<typeof db.events.bulkGet>[0]),
        db.outbox.bulkGet(ids),
      ]);
      const today = dateInZone(timeZone);
      const isoDays = new Map<string, string>();
      ids.forEach((id, i) => {
        const at = stored[i]?.server_ts ?? queued[i]?.event.client_ts;
        if (at !== undefined) isoDays.set(id, dateInZone(timeZone, new Date(at)));
      });
      const day = shortDatesFor([...isoDays.values()], today);
      return new Map([...isoDays].map(([id, iso]) => [id, day(iso)]));
    }, [key, timeZone]) ?? new Map()
  );
}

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
  const [failed, setFailed] = useState(false);
  if (rows.length === 0) return null;

  async function restore(row: DeletedRow) {
    setFailed(false);
    const prepared = prepareRestoreOther(state, row.id, timeZone);
    try {
      if (prepared === null) throw new Error('nothing to restore');
      await submitRollback(who, prepared);
      onNotice(p.restored(row.name));
    } catch {
      setFailed(true);
    }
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
                onClick={() => void restore(row)}
              >
                {p.restore}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Notice tone="error" role="alert" className="cat-page__notice">
        {failed && p.restoreFailed}
      </Notice>
    </section>
  );
}
