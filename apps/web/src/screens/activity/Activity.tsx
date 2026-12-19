import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useEffect, useId, useMemo, useState } from 'react';
import { t } from '../../i18n';
import { DayGap } from '../../components/DayGap';
import { PageHeader } from '../../components/PageHeader';
import { useMoreOnScroll } from '../../components/useNearView';
import {
  avatarFor,
  entriesIn,
  FILTER_KEYS,
  groupByDay,
  planUndo,
  sendUndo,
  useGroupActivity,
  readOwnDeviceId,
  type ActivityEntry,
  type FilterKey,
  type UndoStep,
  type Undoer,
} from '../../features/activity';
import type { PreparedBatchRollback } from '../../features/activity/rollback';
import { ActivityRow } from './ActivityRow';
import { ListSection, RemovalDialog, RollbackDialog, UndoShell } from './UndoDialog';
import { EmptyState } from '../../components/EmptyState';
import { ActivityIcon } from '../../components/icons';
import { useWide } from '../../features/layout/wide';
import { swapContent, swapSide } from '../../app/screen-move';

/** Entries that the feed renders first, and how many more load as its end nears the screen. */
const PAGE_SIZE = 50;

/** Activity tab: the log of changes, newest first, with filters, paging, and undo (F08). */
export function Activity() {
  const a = t.activity;
  const { who, model } = useGroupActivity();
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);
  useEffect(() => readOwnDeviceId(setOwnDeviceId), []);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [undo, setUndo] = useState<UndoStep | null>(null);
  const more = useMoreOnScroll<HTMLButtonElement>(setLimit, PAGE_SIZE, limit);

  const filtered = model === undefined ? [] : entriesIn(model, filter);
  const shown = filtered.slice(0, limit);
  const pickOf = usePick(shown);
  const days = model === undefined ? [] : groupByDay(shown, model.timeZone);

  // What the rows get from the model: the same objects until it changes, so the memoized rows
  // are not drawn again for an open dialog or a page more.
  const rowsOf = useMemo(
    () =>
      model && {
        avatarOf: avatarFor(model.state),
        startUndo: (entry: ActivityEntry) => setUndo(planUndo(model, entry)),
      },
    [model],
  );

  const close = () => setUndo(null);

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

      {undo?.kind === 'unavailable' ? (
        <p className="activity-notice" role="alert">
          {a.undo.unavailable}
        </p>
      ) : null}

      {model === undefined || rowsOf === undefined ? null : filtered.length === 0 ? (
        <EmptyState
          icon={<ActivityIcon className="icon" />}
          title={filter === 'all' ? a.empty : a.emptyFiltered}
        />
      ) : (
        <ul className="activity-list" aria-label={a.listLabel}>
          {days.map((day, i) => (
            <li className="activity-day" key={day.key}>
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

      {who === null || undo === null || undo.kind === 'unavailable' ? null : (
        <OpenDialog step={undo} who={who} close={close} />
      )}
    </section>
  );
}

/** The confirm step that is open. */
function OpenDialog(props: {
  step: Exclude<UndoStep, { kind: 'unavailable' }>;
  who: Undoer;
  close: () => void;
}) {
  const a = t.activity;
  const { step, close } = props;
  const submit = () => sendUndo(props.who, step);
  if (step.kind === 'entity') {
    return (
      <RollbackDialog
        prepared={step.prepared}
        who={props.who}
        confirmLabel={step.newest ? t.common.undoThisChange : a.undo.confirmRestoreBefore}
        warning={step.newest ? undefined : a.undo.dropsLater}
        onDone={close}
        onCancel={close}
      />
    );
  }
  if (step.kind === 'remove') {
    return (
      <RemovalDialog prepared={step.prepared} submit={submit} onDone={close} onCancel={close} />
    );
  }
  return (
    <BatchRollbackDialog prepared={step.prepared} submit={submit} onDone={close} onCancel={close} />
  );
}

// Here, not in UndoDialog.tsx: its copy (t.splitwise) loads with this lazy screen.
interface BatchProps {
  prepared: PreparedBatchRollback;
  submit: () => Promise<unknown>;
  onDone: () => void;
  onCancel: () => void;
}

/**
 * Confirm step of "Undo import" (03 Data model 5b): what the import added, which of it was
 * edited since, and the balances after. Confirm queues one `batch.rolled_back`, and for a backup
 * restore the rollbacks that bring the group's own data back.
 */
function BatchRollbackDialog({ prepared, ...rest }: BatchProps) {
  const u = t.splitwise.undo;
  const editedId = useId();
  const restore = prepared.restore;
  const counts: [string, number][] = restore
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
  const rows = counts.map(([head, count]) => ({ head, cells: [count] }));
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
