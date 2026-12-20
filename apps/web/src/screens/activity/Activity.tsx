import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useEffect, useId, useMemo, useState } from 'react';
import { swapContent, swapSide } from '../../app/screen-move';
import { DayGap } from '../../components/DayGap';
import { EmptyState } from '../../components/EmptyState';
import { Notice } from '../../components/Notice';
import { ActivityIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { SearchBar } from '../../components/SearchBar';
import { Segments } from '../../components/Segments';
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
import { PAGE_SIZE } from '../../features/day-list';
import { useWide } from '../../features/layout/wide';
import { t } from '../../i18n';
import { ActivityRow } from './ActivityRow';
import {
  ListSection,
  RemovalDialog,
  RollbackDialog,
  UndoShell,
  type DialogProps,
} from './UndoDialog';

const a = t.activity;

/** What an empty list says: nothing yet, nothing under this filter, or nothing that matches. */
function emptyTitle(filter: FilterKey, search: string): string {
  if (search.trim() !== '') return a.emptySearch(search.trim());
  return filter === 'all' ? a.empty : a.emptyFiltered;
}

/** Activity tab: the log of changes, newest first, with filters, paging, and undo (F08). */
export function Activity() {
  const { who, model } = useGroupActivity();
  const [ownDeviceId, setOwnDeviceId] = useState<string | null>(null);
  useEffect(() => readOwnDeviceId(setOwnDeviceId), []);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [undo, setUndo] = useState<UndoStep | null>(null);
  // More entries load as the feed's end nears the screen.
  const { more, ref } = useMoreOnScroll<HTMLButtonElement>(setLimit, PAGE_SIZE, limit);
  const filtered = model === undefined ? [] : entriesIn(model, filter, search);
  const shown = filtered.slice(0, limit);
  const pickOf = usePick(shown);
  const days = model === undefined ? [] : groupByDay(shown, model.timeZone);
  // The same objects until the model changes, so the memoized rows are not drawn again for an
  // open dialog or a page more.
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
      <SearchBar
        label={a.search}
        placeholder={a.search}
        value={search}
        onChange={(words) => {
          setSearch(words);
          setLimit(PAGE_SIZE);
        }}
      >
        {/* A pick fades the list over to the new one. */}
        <Segments
          label={a.filtersLabel}
          options={FILTER_KEYS}
          value={filter}
          name={(key) => a.filters[key]}
          look="pills"
          className="activity__filters"
          onChange={(key) =>
            swapContent(() => {
              setFilter(key);
              setLimit(PAGE_SIZE);
            })
          }
        />
      </SearchBar>
      {undo?.kind === 'unavailable' ? (
        <Notice tone="error" look="bar" role="alert" className="activity__alert">
          {a.undo.unavailable}
        </Notice>
      ) : null}
      {model === undefined || rowsOf === undefined ? null : filtered.length === 0 ? (
        <EmptyState icon={<ActivityIcon className="icon" />} title={emptyTitle(filter, search)} />
      ) : (
        <ul aria-label={a.listLabel}>
          {days.map((day, i) => (
            <li className="activity-day" key={day.key}>
              {/* A filter or a search skips days on purpose: the gap marker would be noise. */}
              {filter === 'all' && search.trim() === '' && day.gapBefore ? <DayGap /> : null}
              <h2
                className="text-meta text-caps day-head day-head--sticky"
                id={`activity-day-${i}`}
              >
                {day.label}
              </h2>
              <ul aria-labelledby={`activity-day-${i}`}>
                {day.rows.map((entry) => (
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
          ref={ref}
          onClick={more}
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
function OpenDialog({
  step,
  who,
  close,
}: {
  step: Exclude<UndoStep, { kind: 'unavailable' }>;
  who: Undoer;
  close: () => void;
}) {
  const props = { submit: () => sendUndo(who, step), onDone: close, onCancel: close };
  if (step.kind === 'remove') return <RemovalDialog prepared={step.prepared} {...props} />;
  if (step.kind === 'batch') return <BatchRollbackDialog prepared={step.prepared} {...props} />;
  return (
    <RollbackDialog
      prepared={step.prepared}
      who={who}
      confirmLabel={step.newest ? t.common.undoThisChange : a.undo.confirmRestoreBefore}
      warning={step.newest ? undefined : a.undo.dropsLater}
      onDone={close}
      onCancel={close}
    />
  );
}

/**
 * Confirm step of "Undo import" (03 Data model 5b): what the import added, which of it was
 * edited since, and the balances after. Confirm queues one `batch.rolled_back`, and for a backup
 * restore the rollbacks that bring the group's own data back. Here, not in UndoDialog.tsx: its
 * copy (t.splitwise) loads with this lazy screen.
 */
function BatchRollbackDialog({
  prepared,
  ...rest
}: DialogProps & { prepared: PreparedBatchRollback }) {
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
  return (
    <UndoShell
      {...rest}
      title={restore ? u.restoreTitle : u.dialogTitle}
      body={restore ? u.restoreBody : u.dialogBody}
      table={{
        caption: restore ? u.restoreCounts : u.countsLabel,
        head: [t.common.what, u.colCount],
        rows: counts.map(([head, count]) => ({ head, cells: [count] })),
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
