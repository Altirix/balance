import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Rows a long list draws first, and how many more each "Show more" adds. */
export const PAGE_SIZE = 50;

/*
 * A list of dated rows, newest first: searched a moment after the last key press, drawn a page at
 * a time, grouped by day, with the row open in a panel beside it found and drawn. Back finds the
 * list where it was left: its scroll place, how many rows show, and the search.
 */

/** Wait after the last key press before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 150;

/** What each list (by key) keeps while another screen is open: Expenses and Activity apart. */
const kept = new Map<string, { y: number; limit: number; query: string }>();

/** Lists on screen, by key: opening a panel draws the list again while the old one is still up. */
const listsShown = new Map<string, number>();

export function useListModel<R>(opts: {
  /** Names the list (its group and screen): a kept place belongs to one list. */
  key: string;
  rowsFor: (query: string) => readonly R[];
  /** A row's id, as the open row's id names it. */
  idOf: (row: R) => string;
  /** Coming back (Back, or a link that restores the list) starts where the list was left. */
  comingBack: boolean;
  /** A search to start with ("See in Expenses"). */
  askedQuery: string | null;
  /** The row open in the panel beside the list. */
  openId: string | null;
  /** The list has rows to restore the scroll place over. */
  shown: boolean;
}) {
  // Read once: Back returns to the same place.
  const [start] = useState(() => (opts.comingBack ? (kept.get(opts.key) ?? null) : null));
  const [query, setQuery] = useState(() => start?.query ?? opts.askedQuery ?? '');
  // What is in the search field now; the search runs on `query`.
  const [typed, setTyped] = useState(query);
  const [limit, setLimit] = useState(start?.limit ?? PAGE_SIZE);
  // The query a suggestion ("Filter instead?") was closed for: closed until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const filtered = opts.rowsFor(query);
  // The open row may sit far down (an old expense opened from Activity): whole pages up to it.
  const openAt =
    opts.openId === null ? -1 : filtered.findIndex((r) => opts.idOf(r) === opts.openId);
  if (openAt >= limit) setLimit(Math.ceil((openAt + 1) / PAGE_SIZE) * PAGE_SIZE);

  const setSearch = (next: string) => {
    setQuery(next);
    setTyped(next);
    setLimit(PAGE_SIZE);
  };
  useEffect(() => {
    if (typed === query) return;
    const timer = window.setTimeout(() => {
      setQuery(typed);
      setLimit(PAGE_SIZE);
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [typed, query]);

  const scrollY = useRef(start?.y ?? 0);
  const restored = useRef(false);
  const { key } = opts;
  useEffect(() => {
    const onScroll = () => {
      scrollY.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    listsShown.set(key, (listsShown.get(key) ?? 0) + 1);
    return () => {
      window.removeEventListener('scroll', onScroll);
      listsShown.set(key, (listsShown.get(key) ?? 1) - 1);
    };
  }, [key]);
  // Kept as it changes, not only when the list is left: a list drawn again beside a new panel
  // reads it before this one is gone.
  useEffect(() => {
    kept.set(key, { y: scrollY.current, limit, query: typed });
    return () => {
      kept.set(key, { y: scrollY.current, limit, query: typed });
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

/** True while the list `key` is on screen (a panel opened from it draws it again). */
export function listOnScreen(key: string): boolean {
  return (listsShown.get(key) ?? 0) > 0;
}

/**
 * What a link to the list asks for in its router state: to come back to the list as it was
 * (`restoreList`), or a search to start with (Summary's "See in Expenses").
 */
export function listAsk(state: unknown): { restore: boolean; query: string | null } {
  if (typeof state !== 'object' || state === null) return { restore: false, query: null };
  return {
    restore: 'restoreList' in state && state.restoreList === true,
    query: 'query' in state && typeof state.query === 'string' ? state.query : null,
  };
}
