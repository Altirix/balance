import { useEffect, useMemo, useState } from 'react';
import { t } from '../../i18n';
import { getDeviceId } from '../../db/identity';
import { useGroupSession } from '../../group/session';
import {
  FILTER_KEYS,
  PAGE_SIZE,
  applyFilter,
  pageOf,
  useActivity,
  type FilterKey,
} from '../../features/activity';
import { ActivityEntryCard } from './ActivityEntryCard';

/** Activity tab: the log of changes, newest first, with filters and paging. View only in M1. */
export function Activity() {
  const a = t.activity;
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const model = useActivity(groupId);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void getDeviceId().then((id) => {
      if (live) setOwnDeviceId(id);
    });
    return () => {
      live = false;
    };
  }, []);

  const filtered = useMemo(
    () => (model === undefined ? [] : applyFilter(model.entries, filter)),
    [model, filter],
  );
  const shown = useMemo(() => pageOf(filtered, limit), [filtered, limit]);

  function select(next: FilterKey) {
    setFilter(next);
    setLimit(PAGE_SIZE);
  }

  return (
    <section aria-labelledby="screen-title" className="activity">
      <h1 id="screen-title">{a.title}</h1>
      <div className="activity-chips" role="group" aria-label={a.filtersLabel}>
        {FILTER_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className="activity-chip"
            aria-pressed={filter === key}
            onClick={() => select(key)}
          >
            {a.filters[key]}
          </button>
        ))}
      </div>

      {model === undefined ? null : filtered.length === 0 ? (
        <p className="activity-empty">{filter === 'all' ? a.empty : a.emptyFiltered}</p>
      ) : (
        <>
          <ul className="activity-list" aria-label={a.listLabel}>
            {shown.map((entry) => (
              <ActivityEntryCard
                key={entry.key}
                entry={entry}
                timeZone={model.timeZone}
                ownDeviceId={ownDeviceId}
              />
            ))}
          </ul>
          {shown.length < filtered.length ? (
            <button
              type="button"
              className="button button--secondary activity-more"
              onClick={() => setLimit(limit + PAGE_SIZE)}
            >
              {a.loadMore(shown.length, filtered.length)}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
