import '../../styles/activity.css';
import { useEffect, useMemo, useState } from 'react';
import { t } from '../../i18n';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { getDeviceId } from '../../db/identity';
import { useGroupSession } from '../../group/session';
import {
  FILTER_KEYS,
  PAGE_SIZE,
  applyFilter,
  pageOf,
  useActivity,
  type ActivityEntry,
  type FilterKey,
} from '../../features/activity';
import {
  prepareBatchRollback,
  prepareRollback,
  type PreparedBatchRollback,
  type PreparedRollback,
} from '../../features/activity/rollback';
import { BatchRollbackDialog } from './BatchRollbackDialog';
import { ActivityEntryCard } from './ActivityEntryCard';
import { groupByDay } from './days';
import { RollbackDialog } from './RollbackDialog';

/** Activity tab: the log of changes, newest first, with filters, paging, and undo (F08). */
export function Activity() {
  const a = t.activity;
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const model = useActivity(groupId);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<PreparedRollback | null>(null);
  const [preparingBatch, setPreparingBatch] = useState<PreparedBatchRollback | null>(null);
  const [newest, setNewest] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const memberId = session.status === 'ready' ? session.memberId : undefined;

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
  const days = useMemo(
    () => (model === undefined ? [] : groupByDay(shown, model.timeZone)),
    [model, shown],
  );

  /** Plans the undo on the state with pending changes, then shows the confirm step. */
  function startUndo(entry: ActivityEntry) {
    if (model !== undefined && entry.undo?.kind === 'batch') {
      const batch = prepareBatchRollback(model.state, entry.undo.batchId, model.timeZone);
      setUnavailable(batch === null);
      setPreparingBatch(batch);
      return;
    }
    if (model === undefined || entry.undo?.kind !== 'available') return;
    const prepared = prepareRollback(
      model.state,
      entry.undo.target,
      model.timeZone,
      entry.undo.versionAt,
    );
    setUnavailable(prepared === null);
    setNewest(entry.undo.newest);
    setPreparing(prepared);
  }

  function select(next: FilterKey) {
    setFilter(next);
    setLimit(PAGE_SIZE);
  }

  return (
    <section aria-labelledby="screen-title" className="activity">
      <PageHeader title={a.title} />
      <p className="activity-hint">{a.undo.hint}</p>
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

      {unavailable ? (
        <p className="activity-notice" role="alert">
          {a.undo.unavailable}
        </p>
      ) : null}

      {model === undefined ? null : filtered.length === 0 ? (
        <div className="empty-state">
          <p className="empty-state__title">{filter === 'all' ? a.empty : a.emptyFiltered}</p>
        </div>
      ) : (
        <>
          <ul className="activity-list" aria-label={a.listLabel}>
            {days.map((day, i) => (
              <li className="activity-day" key={`${day.day}-${i}`}>
                {day.gapBefore && filter === 'all' ? <DayGap /> : null}
                <h2 className="day-head activity-day__head" id={`activity-day-${i}`}>
                  {day.label}
                </h2>
                <ul className="activity-day__list" aria-labelledby={`activity-day-${i}`}>
                  {day.entries.map((entry) => (
                    <ActivityEntryCard
                      key={entry.key}
                      entry={entry}
                      timeZone={model.timeZone}
                      ownDeviceId={ownDeviceId}
                      {...(memberId === undefined ? {} : { onUndo: startUndo })}
                    />
                  ))}
                </ul>
              </li>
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

      {preparing !== null && groupId !== undefined && memberId !== undefined ? (
        <RollbackDialog
          prepared={preparing}
          groupId={groupId}
          memberId={memberId}
          confirmLabel={newest ? a.undo.confirm : a.undo.confirmRestoreBefore}
          {...(newest ? {} : { warning: a.undo.dropsLater })}
          onDone={() => setPreparing(null)}
          onCancel={() => setPreparing(null)}
        />
      ) : null}

      {preparingBatch !== null && groupId !== undefined && memberId !== undefined ? (
        <BatchRollbackDialog
          prepared={preparingBatch}
          groupId={groupId}
          memberId={memberId}
          onDone={() => setPreparingBatch(null)}
          onCancel={() => setPreparingBatch(null)}
        />
      ) : null}
    </section>
  );
}
