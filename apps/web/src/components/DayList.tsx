import '../styles/day-list.css';
import type { ReactNode, Ref } from 'react';
import { DayGap } from './DayGap';

/** Scrolls the open row's item into view when it comes to be the open one. */
function bringIntoView(item: HTMLElement | null) {
  if (item === null) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  item.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}

/** One day of a list: its rows, newest first, and whether days with no rows lie above it. */
export interface DayListDay<R> {
  rows: readonly R[];
  gapBefore: boolean;
}

interface DayListProps<D extends DayListDay<unknown>> {
  /** What the list is to a screen reader ("Activity, newest first"). */
  label: string;
  /** Starts the day heads' ids, so each day's rows are named by its head. */
  idBase: string;
  days: readonly D[];
  dayKey: (day: D) => string;
  /** What the day head says (the day, and on Expenses its total). */
  head: (day: D) => ReactNode;
  rowKey: (row: D['rows'][number]) => string;
  row: (row: D['rows'][number]) => ReactNode;
  /** The row open beside the list: it is brought into view. */
  openKey?: string | null;
  /** Shows the ··· marker above a day with empty days before it (off while a search or filter
   *  skips days on purpose). */
  gaps: boolean;
  /** The "Show more" button, while rows are left to show; `ref` loads them as it nears view. */
  more: { text: string; onMore: () => void; ref: Ref<HTMLButtonElement> } | null;
}

/**
 * A long list of dated rows, newest first, grouped by day (Expenses, Activity): sticky day heads,
 * the ··· marker over skipped days, rules between rows, and "Show more" under the list. Each
 * screen gives its own rows and head text.
 */
export function DayList<D extends DayListDay<unknown>>(props: DayListProps<D>) {
  return (
    <>
      <ul className="day-list" aria-label={props.label}>
        {props.days.map((day, i) => (
          <li className="day-list__day" key={props.dayKey(day)}>
            {props.gaps && day.gapBefore ? <DayGap /> : null}
            <h2
              className="text-meta text-caps day-head day-head--sticky"
              id={`${props.idBase}-${i}`}
            >
              {props.head(day)}
            </h2>
            <ul className="day-list__rows" aria-labelledby={`${props.idBase}-${i}`}>
              {day.rows.map((row) => {
                const key = props.rowKey(row);
                return (
                  <li key={key} ref={key === props.openKey ? bringIntoView : undefined}>
                    {props.row(row)}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {props.more === null ? null : (
        <button
          ref={props.more.ref}
          type="button"
          className="button button--secondary button--block day-list__more"
          onClick={props.more.onMore}
        >
          {props.more.text}
        </button>
      )}
    </>
  );
}
