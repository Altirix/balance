import '../../styles/activity.css';
import '../../styles/expenses.css';
import { useOwned } from '../../state/store';
import { matchPath, useLocation, useNavigationType } from '../../app/router';
import { ACTIVITY_CHANGE } from '../../app/panels';
import { DayList } from '../../components/DayList';
import { EmptyState } from '../../components/EmptyState';
import { ActivityIcon } from '../../components/icons';
import { PageHeader } from '../../components/PageHeader';
import { useMoreOnScroll } from '../../components/useNearView';
import {
  activityQueryContext,
  avatarFor,
  dayOf,
  groupByDay,
  searchActivity,
  useGroupActivity,
  useOwnDeviceId,
} from '../../features/activity';
import { PAGE_SIZE, useListModel } from '../../features/day-list';
import { useWide } from '../../features/layout/wide';
import { t } from '../../i18n';
import { ActivityRow } from './ActivityRow';
import { useUndoStep } from './UndoStep';
import { SearchPanel, type SheetKey } from '../search/SearchPanel';

const a = t.activity;

/** The filter-row chips of Activity that open a sheet. */
const ACTIVITY_SHEETS: readonly SheetKey[] = ['kind', 'by', 'date'];

/** Activity tab: the log of changes, newest first, with the list search, paging, and undo (F08). */
export function Activity() {
  const { who, model } = useGroupActivity();
  const ownDeviceId = useOwnDeviceId();
  const undo = useUndoStep(model, who);
  const openKey = matchPath(ACTIVITY_CHANGE, useLocation().pathname)?.params.entryKey ?? null;
  const ctx = model && activityQueryContext(model, who?.memberId ?? '');
  const rowsFor = (query: string) =>
    model === undefined || ctx === undefined ? [] : searchActivity(model, query, ctx);
  const list = useListModel({
    key: `${who?.groupId ?? ''}/activity`,
    rowsFor,
    idOf: (entry) => entry.key,
    comingBack: useNavigationType() === 'POP',
    askedQuery: null,
    openId: openKey,
    shown: model !== undefined,
  });
  const { query: search, filtered, limit } = list;
  // More entries load as the feed's end nears the screen.
  const { more, ref } = useMoreOnScroll<HTMLButtonElement>(list.setLimit, PAGE_SIZE, limit);
  const shown = filtered.slice(0, limit);
  const pickOf = usePick(openKey);
  const days = model === undefined ? [] : groupByDay(shown, model.timeZone);
  // The same objects until the model changes, so the memoized rows are not drawn again for an
  // open dialog or a page more.
  const rowsOf = useOwned(() => ({ avatarOf: model && avatarFor(model.state) }), model).avatarOf;
  return (
    <section aria-labelledby="screen-title" className="activity" aria-busy={list.busy}>
      <PageHeader title={t.common.activity} tabBack />
      {model === undefined || ctx === undefined ? null : (
        <SearchPanel
          words={t.search.lists.activity}
          sheets={ACTIVITY_SHEETS}
          days={new Set(model.entries.map((e) => dayOf(e.at, model.timeZone)))}
          state={model.state}
          ctx={ctx}
          countOf={(query) => rowsFor(query).length}
          value={list.typed}
          onType={list.setTyped}
          onSet={list.setSearch}
          dismissed={list.dismissed}
          onDismiss={list.setDismissed}
        />
      )}
      {model === undefined || rowsOf === undefined ? null : filtered.length === 0 ? (
        <EmptyState
          icon={<ActivityIcon className="icon" />}
          title={search.trim() === '' ? a.empty : a.emptySearch(search.trim())}
        />
      ) : (
        <DayList
          label={a.listLabel}
          idBase="activity-day"
          days={days}
          dayKey={(day) => day.key}
          head={(day) => day.label}
          rowKey={(entry) => entry.key}
          openKey={openKey}
          row={(entry) => (
            <ActivityRow
              entry={entry}
              avatar={rowsOf(entry)}
              timeZone={model.timeZone}
              ownDeviceId={ownDeviceId}
              onUndo={undo.start}
              pick={pickOf(entry.key)}
            />
          )}
          // A search skips days on purpose: the gap marker would be noise.
          gaps={search.trim() === ''}
          more={
            shown.length < filtered.length
              ? { text: a.showMore(shown.length, filtered.length), onMore: more, ref }
              : null
          }
        />
      )}
      {undo.view}
    </section>
  );
}

/**
 * On a wide window a row opens its entry in the panel beside the list (board DesktopActivity), and
 * the open one, named by the address, is marked. On a phone each row unfolds its own (undefined).
 */
function usePick(openKey: string | null) {
  const wide = useWide();
  // The same object for a row while its mark stays, so only the rows whose mark changed are drawn
  // again.
  const picks = useOwned(() => new Map<string, { on: boolean; to: string }>(), openKey);
  return (key: string) => {
    if (!wide) return undefined;
    const pick = picks.get(key) ?? { on: key === openKey, to: `/activity/${key}` };
    picks.set(key, pick);
    return pick;
  };
}
