import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useEffect, useId, useMemo, useState } from 'react';
import { t } from '../../i18n';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { useMoreOnScroll } from '../../components/useNearView';
import { getDeviceId } from '../../db/identity';
import { useGroupSession } from '../../group/session';
import { memberTones } from '../../group/local';
import type { Who } from '../../group/queue';
import {
  entriesIn,
  FILTER_KEYS,
  groupByDay,
  useActivity,
  type ActivityEntry,
  type ActivityModel,
  type FilterKey,
} from '../../features/activity';
import {
  prepareBatchRollback,
  prepareRemoval,
  prepareRollback,
  submitBatchRollback,
  type PreparedBatchRollback,
  type PreparedRemoval,
  type PreparedRollback,
} from '../../features/activity/rollback';
import { ActivityRow, type RowAvatar } from './ActivityRow';
import { ListSection, RemovalDialog, RollbackDialog, UndoShell } from './UndoDialog';
import { EmptyState } from '../../components/EmptyState';
import { ActivityIcon } from '../../components/icons';
import { useWide } from '../../features/layout/wide';
import { swapContent, swapSide } from '../../app/screen-move';

/** Entries that the feed renders first, and how many more load as its end nears the screen. */
const PAGE_SIZE = 50;

/**
 * The confirm step that is open: an undo of one change (of the newest or not), the delete of a
 * new item, or an import.
 */
type Dialog =
  | { kind: 'entity'; prepared: PreparedRollback; newest: boolean }
  | { kind: 'batch'; prepared: PreparedBatchRollback }
  | { kind: 'remove'; prepared: PreparedRemoval }
  | null;

/** Plans the undo of an entry on the state with pending changes; null when it no longer fits. */
function planUndo(model: ActivityModel, entry: ActivityEntry): Dialog {
  const undo = entry.undo;
  if (undo?.kind === 'batch') {
    const prepared = prepareBatchRollback(model.state, undo.batchId, model.timeZone);
    return prepared === null ? null : { kind: 'batch', prepared };
  }
  if (undo?.kind === 'remove') {
    const prepared = prepareRemoval(model.state, undo.entityType, undo.entityId, model.timeZone);
    return prepared === null ? null : { kind: 'remove', prepared };
  }
  if (undo?.kind !== 'available') return null;
  const prepared = prepareRollback(model.state, undo.target, model.timeZone, undo.versionAt);
  return prepared === null ? null : { kind: 'entity', prepared, newest: undo.newest };
}

/** Activity tab: the log of changes, newest first, with filters, paging, and undo (F08). */
export function Activity() {
  const a = t.activity;
  const session = useGroupSession();
  const who: Who | null =
    session.status === 'ready'
      ? { groupId: session.group.group_id, memberId: session.memberId }
      : null;
  const model = useActivity(who?.groupId, who?.memberId);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [unavailable, setUnavailable] = useState(false);
  const more = useMoreOnScroll<HTMLButtonElement>(setLimit, PAGE_SIZE, limit);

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
    () => (model === undefined ? [] : entriesIn(model, filter)),
    [model, filter],
  );
  const shown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);
  const pickOf = usePick(shown);
  const days = useMemo(
    () => (model === undefined ? [] : groupByDay(shown, model.timeZone)),
    [model, shown],
  );

  // What the rows get from the model: the same objects until it changes, so the memoized rows
  // are not drawn again for an open dialog or a page more.
  const rowsOf = useMemo(() => {
    if (model === undefined) return null;
    const startUndo = (entry: ActivityEntry) => {
      const next = planUndo(model, entry);
      setUnavailable(next === null);
      setDialog(next);
    };
    return { avatarOf: avatarFor(model.state), startUndo };
  }, [model]);

  const close = () => setDialog(null);

  return (
    <section aria-labelledby="screen-title" className="activity">
      <PageHeader title={t.common.activity} tabBack />
      <FilterPills
        filter={filter}
        onPick={(key) =>
          swapContent(() => {
            setFilter(key);
            setLimit(PAGE_SIZE);
          })
        }
      />

      {unavailable ? (
        <p className="activity-notice" role="alert">
          {a.undo.unavailable}
        </p>
      ) : null}

      {model === undefined || rowsOf === null ? null : filtered.length === 0 ? (
        <EmptyState
          icon={<ActivityIcon className="icon" />}
          title={filter === 'all' ? a.empty : a.emptyFiltered}
        />
      ) : (
        <ul className="activity-list" aria-label={a.listLabel}>
          {days.map((day, i) => (
            <li className="activity-day" key={`${day.day}-${i}`}>
              {/* A filter skips days on purpose, so the gap marker would only add noise. */}
              {filter === 'all' && day.gapBefore ? <DayGap /> : null}
              <h2 className="day-head activity-day__head" id={`activity-day-${i}`}>
                {day.label}
              </h2>
              <ul className="activity-day__list" aria-labelledby={`activity-day-${i}`}>
                {day.entries.map((entry) => (
                  <ActivityRow
                    key={entry.key}
                    entry={entry}
                    avatar={rowsOf.avatarOf(entry)}
                    timeZone={model.timeZone}
                    ownDeviceId={ownDeviceId}
                    onUndo={who === null ? undefined : rowsOf.startUndo}
                    pick={pickOf(entry.key)}
                  />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {shown.length < filtered.length ? (
        <button
          type="button"
          className="activity-more"
          aria-label={a.loadMoreLabel(shown.length, filtered.length)}
          ref={more.ref}
          onClick={more.more}
        >
          {a.loadMore}
        </button>
      ) : null}

      {who === null ? null : <OpenDialog dialog={dialog} who={who} close={close} />}
    </section>
  );
}

/** The confirm step that is open, if any. */
function OpenDialog({ dialog, who, close }: { dialog: Dialog; who: Who; close: () => void }) {
  const a = t.activity;
  return (
    <>
      {dialog?.kind === 'entity' ? (
        <RollbackDialog
          prepared={dialog.prepared}
          who={who}
          confirmLabel={dialog.newest ? t.common.undoThisChange : a.undo.confirmRestoreBefore}
          warning={dialog.newest ? undefined : a.undo.dropsLater}
          onDone={close}
          onCancel={close}
        />
      ) : null}
      {dialog?.kind === 'remove' ? (
        <RemovalDialog prepared={dialog.prepared} who={who} onDone={close} onCancel={close} />
      ) : null}
      {dialog?.kind === 'batch' ? (
        <BatchRollbackDialog prepared={dialog.prepared} who={who} onDone={close} onCancel={close} />
      ) : null}
    </>
  );
}

/**
 * The avatar of each entry's author: their initial in their tone, or the app's own mark. The same
 * author gets the same object each time, so the memoized rows see no change.
 */
function avatarFor(state: ActivityModel['state']): (entry: ActivityEntry) => RowAvatar {
  const tones = memberTones(state);
  const system: RowAvatar = { kind: 'system' };
  const members = new Map<string, RowAvatar>();
  return (entry) => {
    if (entry.authorId === null) return entry.author === t.common.balance ? system : null;
    const member = state.members[entry.authorId];
    if (member === undefined) return null;
    let avatar = members.get(entry.authorId);
    if (avatar === undefined) {
      avatar = { kind: 'member', name: member.data.name, tone: tones.get(entry.authorId) ?? 0 };
      members.set(entry.authorId, avatar);
    }
    return avatar;
  };
}

// Here, not in UndoDialog.tsx: its copy (t.splitwise) loads with this lazy screen.
interface BatchProps {
  prepared: PreparedBatchRollback;
  who: Who;
  onDone: () => void;
  onCancel: () => void;
}

/**
 * Confirm step of "Undo import" (03 Data model 5b): what the import added, which of it was
 * edited since, and the balances after. Confirm queues one `batch.rolled_back`, and for a backup
 * restore the rollbacks that bring the group's own data back.
 */
function BatchRollbackDialog({ prepared, who, ...rest }: BatchProps) {
  const u = t.splitwise.undo;
  const editedId = useId();
  const restore = prepared.restore;
  const rows: [string, number][] = restore
    ? [
        [u.expensesRemoved, prepared.expenses],
        [u.paymentsRemoved, prepared.payments],
        [u.members, prepared.members],
        [u.expensesBack, prepared.backExpenses],
        [u.paymentsBack, prepared.backPayments],
      ]
    : [
        [t.common.expenses, prepared.expenses],
        [t.common.payments, prepared.payments],
        [u.members, prepared.members],
      ];
  return (
    <UndoShell
      {...rest}
      title={restore ? u.restoreTitle : u.dialogTitle}
      body={restore ? u.restoreBody : u.dialogBody}
      table={{
        caption: restore ? u.restoreCounts : u.countsLabel,
        head: [t.common.what, u.colCount],
        rows,
      }}
      effects={prepared.effects}
      notes={[u.historyNote]}
      failedText={u.failed}
      confirmLabel={restore ? u.restoreConfirm : t.common.undoImport}
      cancelLabel={restore ? u.restoreCancel : u.cancel}
      submit={() => submitBatchRollback(who, prepared)}
    >
      {prepared.edited.length > 0 ? (
        <ListSection
          id={editedId}
          title={u.editedTitle}
          body={u.editedBody}
          items={prepared.edited}
        />
      ) : null}
    </UndoShell>
  );
}

/**
 * A wide window shows the changes of one entry in the side column (board DesktopActivity): the
 * newest shown until another is picked. On a phone each row unfolds its own (undefined).
 */
function usePick(shown: readonly { key: string }[]) {
  const wide = useWide();
  const [picked, setPicked] = useState<string | null>(null);
  const current = shown.some((e) => e.key === picked) ? picked : (shown[0]?.key ?? null);
  // Two shared objects, not one per row, so only the rows whose pick changed are drawn again.
  const [on, off] = useMemo(() => {
    const set = (key: string) => swapSide(() => setPicked(key));
    return [
      { on: true, set },
      { on: false, set },
    ];
  }, []);
  return (key: string) => (wide ? (key === current ? on : off) : undefined);
}

/** The filter pills above the log; a pick fades the list over to the new one. */
function FilterPills({ filter, onPick }: { filter: FilterKey; onPick: (key: FilterKey) => void }) {
  const a = t.activity;
  return (
    <div className="activity-pills" role="group" aria-label={a.filtersLabel}>
      {FILTER_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          className="activity-pill"
          aria-pressed={filter === key}
          onClick={() => onPick(key)}
        >
          {a.filters[key]}
        </button>
      ))}
    </div>
  );
}
