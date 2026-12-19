import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { daysBetween } from '../../group/format';

/*
 * A list of dated rows, newest first: searched a moment after the last key press, drawn a page at
 * a time, grouped by day, with the row open in a panel beside it found and drawn. Back finds the
 * list where it was left: its scroll place, how many rows show, and the search.
 */

export interface Day<R> {
  date: string;
  rows: R[];
  /** Every row of the day, so a day cut by "Show more" keeps its total. */
  all: R[];
  /** Days with no rows lie between this day and the newer one above (the ··· marker). */
  gapBefore: boolean;
}

/** `shown` (newest first) by day. No month heads: a day of another year says its year. */
export function byDay<R extends { date: string }>(
  shown: readonly R[],
  all: readonly R[],
): Day<R>[] {
  const ofDate = new Map<string, R[]>();
  for (const r of all) {
    const day = ofDate.get(r.date);
    if (day === undefined) ofDate.set(r.date, [r]);
    else day.push(r);
  }
  const days: Day<R>[] = [];
  for (const row of shown) {
    const last = days.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else {
      const gapBefore = last !== undefined && daysBetween(row.date, last.date) > 1;
      days.push({ date: row.date, rows: [row], all: ofDate.get(row.date) ?? [], gapBefore });
    }
  }
  return days;
}

/** Wait after the last key press before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 150;

/** What a list keeps while another screen is open. */
let kept: { key: string; y: number; limit: number; query: string } | null = null;

/** Lists on screen: opening a panel draws the list again while the old one is still up. */
let listsShown = 0;

/** Scrolls the open row's item into view when it comes to be the open one. */
export function bringIntoView(item: HTMLElement | null) {
  if (item === null) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  item.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
}

export function useListModel<R extends { id: string }>(opts: {
  /** The group: a kept place belongs to one list. */
  key: string;
  rowsFor: (query: string) => readonly R[];
  /** Coming back (Back, or a link that restores the list) starts where the list was left. */
  comingBack: boolean;
  /** A search to start with ("See in Expenses"). */
  askedQuery: string | null;
  /** The row open in the panel beside the list. */
  openId: string | null;
  pageSize: number;
  /** The list has rows to restore the scroll place over. */
  shown: boolean;
}) {
  const { pageSize } = opts;
  // Read once: Back returns to the same place.
  const [start] = useState(() => (opts.comingBack && kept?.key === opts.key ? kept : null));
  const [query, setQuery] = useState(() => start?.query ?? opts.askedQuery ?? '');
  // What is in the search field now; the search runs on `query`.
  const [typed, setTyped] = useState(query);
  const [limit, setLimit] = useState(start?.limit ?? pageSize);
  // The query a suggestion ("Filter instead?") was closed for: closed until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const filtered = opts.rowsFor(query);
  // The open row may sit far down (an old expense opened from Activity): whole pages up to it.
  const openAt = opts.openId === null ? -1 : filtered.findIndex((r) => r.id === opts.openId);
  if (openAt >= limit) setLimit(Math.ceil((openAt + 1) / pageSize) * pageSize);

  const setSearch = (next: string) => {
    setQuery(next);
    setTyped(next);
    setLimit(pageSize);
  };
  useEffect(() => {
    if (typed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(typed);
      setLimit(pageSize);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [typed, query, pageSize]);

  const scrollY = useRef(start?.y ?? 0);
  const restored = useRef(false);
  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    listsShown += 1;
    return () => {
      window.removeEventListener('scroll', onScroll);
      listsShown -= 1;
    };
  }, []);
  // Kept as it changes, not only when the list is left: a list drawn again beside a new panel
  // reads it before this one is gone.
  const { key } = opts;
  useEffect(() => {
    kept = { key, y: scrollY.current, limit, query: typed };
    return () => {
      kept = { key, y: scrollY.current, limit, query: typed };
    };
  }, [key, limit, typed]);
  useLayoutEffect(() => {
    if (restored.current || !opts.shown) return;
    restored.current = true;
    if (start !== null && start.y > 0) window.scrollTo(0, start.y);
  }, [opts.shown, start]);

  return {
    query,
    typed,
    setTyped,
    setSearch,
    filtered,
    limit,
    setLimit,
    busy: typed !== query,
    dismissed,
    setDismissed,
  };
}

/** True while a list is on screen (a panel opened from it draws it again). */
export function listOnScreen(): boolean {
  return listsShown > 0;
}
