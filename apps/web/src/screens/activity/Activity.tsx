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
  type ActivityModel,
  type FilterKey,
} from '../../features/activity';
import {
  prepareBatchRollback,
  prepareRollback,
  type PreparedBatchRollback,
  type PreparedRollback,
} from '../../features/activity/rollback';
import { BatchRollbackDialog } from './BatchRollbackDialog';
import { ActivityRow, type RowAvatar } from './ActivityRow';
import { memberTones } from '../../group/local';
import { groupByDay } from './days';
import { RollbackDialog } from './RollbackDialog';

/** Activity tab: the log of changes, newest first, with filters, paging, and undo (F08). */
export function Activity() {
  const a = t.activity;
  const session = useGroupSession();
  const groupId = session.status === 'ready' ? session.group.group_id : undefined;
  const memberId = session.status === 'ready' ? session.memberId : undefined;
  const model = useActivity(groupId, memberId);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<PreparedRollback | null>(null);
  const [preparingBatch, setPreparingBatch] = useState<PreparedBatchRollback | null>(null);
  const [newest, setNewest] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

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

  const undoAction = memberId === undefined ? undefined : startUndo;

  return (
    <section aria-labelledby="screen-title" className="activity">
      <PageHeader title={t.common.activity} />
      <FilterChips value={filter} onSelect={select} />

      {unavailable ? (
        <p className="activity-notice" role="alert">
          {a.undo.unavailable}
        </p>
      ) : null}

      {model === undefined ? null : filtered.length === 0 ? (
        <EmptyList filtered={filter !== 'all'} />
      ) : (
        <DayList
          days={days}
          avatarOf={avatarFor(model.state)}
          timeZone={model.timeZone}
          ownDeviceId={ownDeviceId}
          onUndo={undoAction}
          // A filter skips days on purpose, so the gap marker would only add noise.
          gaps={filter === 'all'}
          shownCount={shown.length}
          total={filtered.length}
          onMore={() => setLimit(limit + PAGE_SIZE)}
        />
      )}

      {groupId !== undefined && memberId !== undefined ? (
        <UndoDialogs
          who={{ groupId, memberId }}
          preparing={preparing}
          newest={newest}
          preparingBatch={preparingBatch}
          onClose={() => setPreparing(null)}
          onCloseBatch={() => setPreparingBatch(null)}
        />
      ) : null}
    </section>
  );
}

/** The avatar of each entry's author: their initial in their tone, or the app's own mark. */
function avatarFor(state: ActivityModel['state']): (entry: ActivityEntry) => RowAvatar {
  const tones = memberTones(state);
  return (entry) => {
    if (entry.authorId === null)
      return entry.author === t.common.balance ? { kind: 'system' } : null;
    const member = state.members[entry.authorId];
    if (member === undefined) return null;
    return { kind: 'member', name: member.data.name, tone: tones.get(entry.authorId) ?? 0 };
  };
}

/** The filter pills: All, Expenses, Payments, Edits, Mine. They scroll sideways. */
function FilterChips({
  value,
  onSelect,
}: {
  value: FilterKey;
  onSelect: (key: FilterKey) => void;
}) {
  const a = t.activity;
  return (
    <div className="activity-pills" role="group" aria-label={a.filtersLabel}>
      {FILTER_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          className="activity-pill"
          aria-pressed={value === key}
          onClick={() => onSelect(key)}
        >
          {a.filters[key]}
        </button>
      ))}
    </div>
  );
}

function EmptyList({ filtered }: { filtered: boolean }) {
  const a = t.activity;
  return (
    <div className="empty-state">
      <p className="empty-state__title">{filtered ? a.emptyFiltered : a.empty}</p>
    </div>
  );
}

interface DayListProps {
  days: ReturnType<typeof groupByDay>;
  avatarOf: (entry: ActivityEntry) => RowAvatar;
  timeZone: string;
  ownDeviceId: string | null;
  /** Missing when this device has no member (no undo). */
  onUndo: ((entry: ActivityEntry) => void) | undefined;
  /** Show the gap marker between days that are not next to each other. */
  gaps: boolean;
  shownCount: number;
  total: number;
  onMore: () => void;
}

/** The entries by day, then "Load more". */
function DayList({
  days,
  avatarOf,
  timeZone,
  ownDeviceId,
  onUndo,
  gaps,
  shownCount,
  total,
  onMore,
}: DayListProps) {
  const a = t.activity;
  return (
    <>
      <ul className="activity-list" aria-label={a.listLabel}>
        {days.map((day, i) => (
          <li className="activity-day" key={`${day.day}-${i}`}>
            {gaps && day.gapBefore ? <DayGap /> : null}
            <h2 className="day-head activity-day__head" id={`activity-day-${i}`}>
              {day.label}
            </h2>
            <ul className="activity-day__list" aria-labelledby={`activity-day-${i}`}>
              {day.entries.map((entry) => (
                <ActivityRow
                  key={entry.key}
                  entry={entry}
                  avatar={avatarOf(entry)}
                  timeZone={timeZone}
                  ownDeviceId={ownDeviceId}
                  onUndo={onUndo}
                />
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {shownCount < total ? (
        <button
          type="button"
          className="activity-more"
          aria-label={a.loadMoreLabel(shownCount, total)}
          onClick={onMore}
        >
          {a.loadMore}
        </button>
      ) : null}
    </>
  );
}

interface UndoDialogsProps {
  who: { groupId: string; memberId: string };
  preparing: PreparedRollback | null;
  /** The undo is of the newest change; otherwise it restores the version before. */
  newest: boolean;
  preparingBatch: PreparedBatchRollback | null;
  onClose: () => void;
  onCloseBatch: () => void;
}

/** The confirm step of an undo, or of an import undo. */
function UndoDialogs({
  who,
  preparing,
  newest,
  preparingBatch,
  onClose,
  onCloseBatch,
}: UndoDialogsProps) {
  const a = t.activity;
  return (
    <>
      {preparing !== null ? (
        <RollbackDialog
          prepared={preparing}
          groupId={who.groupId}
          memberId={who.memberId}
          confirmLabel={newest ? t.common.undoThisChange : a.undo.confirmRestoreBefore}
          {...(newest ? {} : { warning: a.undo.dropsLater })}
          onDone={onClose}
          onCancel={onClose}
        />
      ) : null}
      {preparingBatch !== null ? (
        <BatchRollbackDialog
          prepared={preparingBatch}
          groupId={who.groupId}
          memberId={who.memberId}
          onDone={onCloseBatch}
          onCancel={onCloseBatch}
        />
      ) : null}
    </>
  );
}
